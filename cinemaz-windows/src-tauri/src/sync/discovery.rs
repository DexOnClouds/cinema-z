use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpStream, UdpSocket};
use tokio::sync::{watch, RwLock};

use super::protocol::now_ms;

const MQTT_BROKERS: &[&str] = &["broker.hivemq.com:1883", "broker.emqx.io:1883"];
const MQTT_TOPIC_PREFIX: &str = "cinemaz/v1/rooms";
const LAN_DISCOVERY_PORT: u16 = 45455;
const LAN_DISCOVER_MAGIC: &[u8] = b"CINEMAZ_DISCOVER_V1";
const ROOM_STALE_MS: u64 = 45_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomListing {
    pub room_id: String,
    pub room_name: String,
    pub host_name: String,
    pub ticket: String,
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
}

fn encode_remaining_len(mut len: usize, out: &mut Vec<u8>) {
    loop {
        let mut byte = (len % 128) as u8;
        len /= 128;
        if len > 0 {
            byte |= 0x80;
        }
        out.push(byte);
        if len == 0 {
            break;
        }
    }
}

fn encode_str(s: &[u8], out: &mut Vec<u8>) {
    let len = s.len() as u16;
    out.extend_from_slice(&len.to_be_bytes());
    out.extend_from_slice(s);
}

fn build_connect_packet(
    client_id: &str,
    keep_alive_secs: u16,
    lwt: Option<(&str, &[u8])>,
) -> Vec<u8> {
    let mut var_header_and_payload = Vec::new();
    // Protocol Name "MQTT", Level 4 (3.1.1)
    encode_str(b"MQTT", &mut var_header_and_payload);
    var_header_and_payload.push(0x04);

    let mut flags = 0x02u8; // Clean Session
    if lwt.is_some() {
        flags |= 0x04 | 0x20; // Will Flag + Will Retain (QoS 0)
    }
    var_header_and_payload.push(flags);
    var_header_and_payload.extend_from_slice(&keep_alive_secs.to_be_bytes());

    encode_str(client_id.as_bytes(), &mut var_header_and_payload);
    if let Some((will_topic, will_msg)) = lwt {
        encode_str(will_topic.as_bytes(), &mut var_header_and_payload);
        encode_str(will_msg, &mut var_header_and_payload);
    }

    let mut pkt = vec![0x10];
    encode_remaining_len(var_header_and_payload.len(), &mut pkt);
    pkt.extend_from_slice(&var_header_and_payload);
    pkt
}

fn build_publish_packet(topic: &str, payload: &[u8], retain: bool) -> Vec<u8> {
    let mut body = Vec::new();
    encode_str(topic.as_bytes(), &mut body);
    body.extend_from_slice(payload);

    let header = if retain { 0x31 } else { 0x30 };
    let mut pkt = vec![header];
    encode_remaining_len(body.len(), &mut pkt);
    pkt.extend_from_slice(&body);
    pkt
}

fn build_subscribe_packet(packet_id: u16, topic_filter: &str) -> Vec<u8> {
    let mut body = Vec::new();
    body.extend_from_slice(&packet_id.to_be_bytes());
    encode_str(topic_filter.as_bytes(), &mut body);
    body.push(0x00); // QoS 0

    let mut pkt = vec![0x82];
    encode_remaining_len(body.len(), &mut pkt);
    pkt.extend_from_slice(&body);
    pkt
}

async fn read_mqtt_packet(stream: &mut TcpStream) -> Result<(u8, Vec<u8>), String> {
    let mut first = [0u8; 1];
    stream
        .read_exact(&mut first)
        .await
        .map_err(|e| format!("read header: {e}"))?;

    let mut mult = 1usize;
    let mut rem_len = 0usize;
    for _ in 0..4 {
        let mut b = [0u8; 1];
        stream
            .read_exact(&mut b)
            .await
            .map_err(|e| format!("read len: {e}"))?;
        rem_len += ((b[0] & 0x7f) as usize) * mult;
        if b[0] & 0x80 == 0 {
            break;
        }
        mult *= 128;
    }

    if rem_len > 256 * 1024 {
        return Err("packet too large".to_string());
    }

    let mut payload = vec![0u8; rem_len];
    if rem_len > 0 {
        stream
            .read_exact(&mut payload)
            .await
            .map_err(|e| format!("read body: {e}"))?;
    }
    Ok((first[0], payload))
}

fn parse_publish_payload(packet_type: u8, body: &[u8]) -> Option<&[u8]> {
    if body.len() < 2 {
        return None;
    }
    let topic_len = u16::from_be_bytes([body[0], body[1]]) as usize;
    let mut idx = 2 + topic_len;
    let qos = (packet_type >> 1) & 0x03;
    if qos > 0 {
        idx += 2;
    }
    if idx > body.len() {
        return None;
    }
    Some(&body[idx..])
}

async fn connect_mqtt(
    client_id: &str,
    keep_alive_secs: u16,
    lwt: Option<(&str, &[u8])>,
) -> Option<TcpStream> {
    let connect_pkt = build_connect_packet(client_id, keep_alive_secs, lwt);
    for addr in MQTT_BROKERS {
        let Ok(Ok(mut stream)) =
            tokio::time::timeout(Duration::from_secs(3), TcpStream::connect(addr)).await
        else {
            continue;
        };
        if stream.write_all(&connect_pkt).await.is_err() {
            continue;
        }
        let Ok(Ok((ptype, body))) =
            tokio::time::timeout(Duration::from_secs(3), read_mqtt_packet(&mut stream)).await
        else {
            continue;
        };
        if (ptype & 0xf0) == 0x20 && body.len() >= 2 && body[1] == 0x00 {
            return Some(stream);
        }
    }
    None
}

/// Spawns background tasks that advertise the active room over MQTT (with LWT cleanup)
/// and LAN UDP broadcast until `shutdown_rx` signals true.
pub fn spawn_room_advertiser(
    listing: Arc<RwLock<RoomListing>>,
    mut shutdown_rx: watch::Receiver<bool>,
) {
    // 1. Internet MQTT advertiser with Last Will & Testament
    let mqtt_listing = listing.clone();
    let mut mqtt_shutdown = shutdown_rx.clone();
    tokio::spawn(async move {
        let room_id = mqtt_listing.read().await.room_id.clone();
        let topic = format!("{MQTT_TOPIC_PREFIX}/{room_id}");
        let client_id = format!("cinemaz-host-{room_id}-{}", now_ms() % 10000);

        loop {
            if *mqtt_shutdown.borrow() {
                break;
            }

            let Some(mut stream) = connect_mqtt(&client_id, 10, Some((&topic, b""))).await else {
                tokio::select! {
                    _ = mqtt_shutdown.changed() => break,
                    _ = tokio::time::sleep(Duration::from_secs(3)) => continue,
                }
            };

            let mut refresh = tokio::time::interval(Duration::from_secs(8));
            refresh.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

            loop {
                tokio::select! {
                    _ = mqtt_shutdown.changed() => {
                        let clear_pkt = build_publish_packet(&topic, b"", true);
                        let _ = stream.write_all(&clear_pkt).await;
                        let _ = stream.write_all(&[0xE0, 0x00]).await; // DISCONNECT
                        return;
                    }
                    _ = refresh.tick() => {
                        let payload = {
                            let mut guard = mqtt_listing.write().await;
                            guard.updated_at_ms = now_ms();
                            serde_json::to_vec(&*guard).unwrap_or_default()
                        };
                        let pub_pkt = build_publish_packet(&topic, &payload, true);
                        if stream.write_all(&pub_pkt).await.is_err() {
                            break;
                        }
                        if stream.write_all(&[0xC0, 0x00]).await.is_err() {
                            break;
                        }
                    }
                }
            }
        }
    });

    // 2. LAN UDP responder
    tokio::spawn(async move {
        let Ok(sock) = UdpSocket::bind(("0.0.0.0", LAN_DISCOVERY_PORT)).await else {
            return;
        };
        let mut buf = [0u8; 256];
        loop {
            tokio::select! {
                _ = shutdown_rx.changed() => break,
                res = sock.recv_from(&mut buf) => {
                    let Ok((n, src)) = res else { continue; };
                    if &buf[..n] == LAN_DISCOVER_MAGIC {
                        let data = {
                            let mut guard = listing.write().await;
                            guard.updated_at_ms = now_ms();
                            serde_json::to_vec(&*guard).unwrap_or_default()
                        };
                        let _ = sock.send_to(&data, src).await;
                    }
                }
            }
        }
    });
}

async fn discover_via_mqtt() -> Vec<RoomListing> {
    let client_id = format!("cinemaz-scan-{}", now_ms() % 1_000_000);
    let Some(mut stream) = connect_mqtt(&client_id, 15, None).await else {
        return Vec::new();
    };

    let filter = format!("{MQTT_TOPIC_PREFIX}/+");
    let sub_pkt = build_subscribe_packet(1, &filter);
    if stream.write_all(&sub_pkt).await.is_err() {
        return Vec::new();
    }

    let mut rooms = Vec::new();
    let deadline = tokio::time::Instant::now() + Duration::from_millis(1200);
    let mut got_suback = false;

    loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            break;
        }
        // After SUBACK, wait a short window for retained PUBLISH burst
        let wait = if got_suback {
            remaining.min(Duration::from_millis(280))
        } else {
            remaining
        };

        match tokio::time::timeout(wait, read_mqtt_packet(&mut stream)).await {
            Ok(Ok((ptype, body))) => {
                let kind = ptype & 0xf0;
                if kind == 0x90 {
                    got_suback = true;
                } else if kind == 0x30 {
                    if let Some(payload) = parse_publish_payload(ptype, &body) {
                        if !payload.is_empty() {
                            if let Ok(room) = serde_json::from_slice::<RoomListing>(payload) {
                                rooms.push(room);
                            }
                        }
                    }
                }
            }
            _ => break,
        }
    }

    let _ = stream.write_all(&[0xE0, 0x00]).await;
    rooms
}

async fn discover_via_lan() -> Vec<RoomListing> {
    let Ok(sock) = UdpSocket::bind("0.0.0.0:0").await else {
        return Vec::new();
    };
    let _ = sock.set_broadcast(true);
    let _ = sock
        .send_to(LAN_DISCOVER_MAGIC, ("255.255.255.255", LAN_DISCOVERY_PORT))
        .await;
    let _ = sock
        .send_to(LAN_DISCOVER_MAGIC, ("127.0.0.1", LAN_DISCOVERY_PORT))
        .await;

    let mut rooms = Vec::new();
    let mut buf = [0u8; 4096];
    let deadline = tokio::time::Instant::now() + Duration::from_millis(400);
    loop {
        let rem = deadline.saturating_duration_since(tokio::time::Instant::now());
        if rem.is_zero() {
            break;
        }
        match tokio::time::timeout(rem, sock.recv_from(&mut buf)).await {
            Ok(Ok((n, _))) => {
                if let Ok(room) = serde_json::from_slice::<RoomListing>(&buf[..n]) {
                    rooms.push(room);
                }
            }
            _ => break,
        }
    }
    rooms
}

/// Returns all currently active rooms sorted with the most recently created room first.
pub async fn fetch_active_rooms() -> Vec<RoomListing> {
    let (mqtt_rooms, lan_rooms) = tokio::join!(discover_via_mqtt(), discover_via_lan());
    let now = now_ms();
    let mut by_id: HashMap<String, RoomListing> = HashMap::new();

    for room in mqtt_rooms.into_iter().chain(lan_rooms.into_iter()) {
        if now.saturating_sub(room.updated_at_ms) > ROOM_STALE_MS {
            continue;
        }
        by_id
            .entry(room.room_id.clone())
            .and_modify(|existing| {
                if room.updated_at_ms > existing.updated_at_ms {
                    *existing = room.clone();
                }
            })
            .or_insert(room);
    }

    let mut list: Vec<RoomListing> = by_id.into_values().collect();
    list.sort_by(|a, b| b.created_at_ms.cmp(&a.created_at_ms));
    list
}
