pub mod discovery;
pub mod protocol;

use crate::player::{compare_files, compute_file_fingerprint, FileFingerprint};
use discovery::{fetch_active_rooms, spawn_room_advertiser, RoomListing};
use iroh::{
    endpoint::{presets, Connection, RecvStream, SendStream},
    Endpoint, EndpointAddr,
};
use iroh_tickets::{endpoint::EndpointTicket, Ticket};
use protocol::{now_ms, ControlAction, SyncEventToFrontend, SyncWireMessage, CINEMAZ_ALPN};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc,
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::{mpsc, watch, Mutex, RwLock};

const PING_INTERVAL_MS: u64 = 400;
const READ_TIMEOUT_MS: u64 = 1500;

struct ActiveSession {
    tx: Arc<RwLock<Option<mpsc::Sender<SyncWireMessage>>>>,
    shutdown_tx: watch::Sender<bool>,
    endpoint: Endpoint,
    local_name: Arc<RwLock<String>>,
    local_file: Arc<RwLock<Option<FileFingerprint>>>,
    peer_file: Arc<RwLock<Option<FileFingerprint>>>,
    listing: Option<Arc<RwLock<RoomListing>>>,
    custom_room_name: bool,
}

pub struct SyncManager {
    session: Mutex<Option<ActiveSession>>,
}

impl SyncManager {
    pub fn new() -> Self {
        Self {
            session: Mutex::new(None),
        }
    }

    async fn close_existing(&self) {
        let existing = {
            let mut guard = self.session.lock().await;
            guard.take()
        };
        if let Some(sess) = existing {
            if let Some(tx) = sess.tx.read().await.as_ref() {
                let _ = tx.try_send(SyncWireMessage::Leave);
            }
            let _ = sess.shutdown_tx.send(true);
            tokio::time::sleep(Duration::from_millis(40)).await;
            sess.endpoint.close().await;
        }
    }
}

fn format_room_name(display_name: &str) -> String {
    let trimmed = display_name.trim();
    if trimmed.is_empty() {
        "Friend's room".to_string()
    } else {
        format!("{trimmed}'s room")
    }
}

fn validate_pin(password: &str) -> Result<String, String> {
    let trimmed = password.trim();
    if trimmed.len() != 4 || !trimmed.chars().all(|c| c.is_ascii_digit()) {
        return Err("Password must be exactly 4 digits".to_string());
    }
    Ok(trimmed.to_string())
}

fn emit_event(app: &AppHandle, event: SyncEventToFrontend) {
    let _ = app.emit("sync-event", event);
}

fn emit_disconnect_once(app: &AppHandle, flag: &AtomicBool, reason: String) {
    if !flag.swap(true, Ordering::SeqCst) {
        emit_event(app, SyncEventToFrontend::PeerDisconnected { reason });
    }
}

async fn write_wire_message(send: &mut SendStream, msg: &SyncWireMessage) -> Result<(), String> {
    let mut line = serde_json::to_string(msg).map_err(|e| format!("Serialize error: {e}"))?;
    line.push('\n');
    send.write_all(line.as_bytes())
        .await
        .map_err(|e| format!("Send failed: {e}"))
}

async fn emit_file_comparison(
    app: &AppHandle,
    local_file: &Arc<RwLock<Option<FileFingerprint>>>,
    peer_file: &Arc<RwLock<Option<FileFingerprint>>>,
) {
    let local_guard = local_file.read().await;
    let peer_guard = peer_file.read().await;
    if let Some(peer) = peer_guard.as_ref() {
        let (is_match, mismatch_reason, filename_differs) =
            if let Some(local) = local_guard.as_ref() {
                compare_files(local, peer)
            } else {
                (
                    true,
                    Some("Select your movie file to verify match".to_string()),
                    false,
                )
            };
        emit_event(
            app,
            SyncEventToFrontend::PeerFileUpdated {
                file: peer.clone(),
                is_match,
                mismatch_reason,
                filename_differs,
            },
        );
    }
}

fn spawn_stream_loops(
    app: AppHandle,
    conn: Connection,
    mut send: SendStream,
    mut reader: BufReader<RecvStream>,
    mut rx: mpsc::Receiver<SyncWireMessage>,
    tx: mpsc::Sender<SyncWireMessage>,
    mut session_shutdown_rx: watch::Receiver<bool>,
    mut conn_shutdown_rx: watch::Receiver<bool>,
    conn_shutdown_tx: watch::Sender<bool>,
    local_file: Arc<RwLock<Option<FileFingerprint>>>,
    peer_file: Arc<RwLock<Option<FileFingerprint>>>,
    rtt_ms: Arc<AtomicU64>,
    initial_peer_name: String,
) {
    let disconnected_emitted = Arc::new(AtomicBool::new(false));
    let mut write_session_shutdown = session_shutdown_rx.clone();
    let mut write_conn_shutdown = conn_shutdown_rx.clone();
    let write_app = app.clone();
    let write_disc = disconnected_emitted.clone();

    tokio::spawn(async move {
        let mut ping_interval = tokio::time::interval(Duration::from_millis(PING_INTERVAL_MS));
        ping_interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            tokio::select! {
                _ = write_session_shutdown.changed() => {
                    break;
                }
                _ = write_conn_shutdown.changed() => {
                    break;
                }
                maybe_msg = rx.recv() => {
                    let Some(msg) = maybe_msg else { break; };
                    if let Err(e) = write_wire_message(&mut send, &msg).await {
                        emit_disconnect_once(&write_app, &write_disc, e);
                        break;
                    }
                }
                _ = ping_interval.tick() => {
                    let ping = SyncWireMessage::Ping { sent_at_ms: now_ms() };
                    if write_wire_message(&mut send, &ping).await.is_err() {
                        emit_disconnect_once(
                            &write_app,
                            &write_disc,
                            "Connection lost".to_string(),
                        );
                        break;
                    }
                }
            }
        }
        let _ = send.finish();
    });

    let read_disc = disconnected_emitted;
    tokio::spawn(async move {
        let mut line = String::new();
        let mut peer_display_name = initial_peer_name;

        loop {
            line.clear();
            tokio::select! {
                _ = session_shutdown_rx.changed() => {
                    break;
                }
                _ = conn_shutdown_rx.changed() => {
                    break;
                }
                _ = conn.closed() => {
                    emit_disconnect_once(
                        &app,
                        &read_disc,
                        "Friend disconnected".to_string(),
                    );
                    break;
                }
                res = tokio::time::timeout(
                    Duration::from_millis(READ_TIMEOUT_MS),
                    reader.read_line(&mut line),
                ) => {
                    match res {
                        Err(_) => {
                            emit_disconnect_once(
                                &app,
                                &read_disc,
                                "Connection timed out (network dropped)".to_string(),
                            );
                            break;
                        }
                        Ok(Ok(0)) => {
                            emit_disconnect_once(
                                &app,
                                &read_disc,
                                "Friend left the room".to_string(),
                            );
                            break;
                        }
                        Ok(Err(e)) => {
                            emit_disconnect_once(
                                &app,
                                &read_disc,
                                format!("Connection lost: {e}"),
                            );
                            break;
                        }
                        Ok(Ok(_)) => {
                            let trimmed = line.trim();
                            if trimmed.is_empty() {
                                continue;
                            }
                            let Ok(msg) = serde_json::from_str::<SyncWireMessage>(trimmed) else {
                                continue;
                            };

                            match msg {
                                SyncWireMessage::Hello { display_name, file, is_rejoin, .. } => {
                                    peer_display_name = display_name.clone();
                                    emit_event(&app, SyncEventToFrontend::PeerConnected {
                                        display_name,
                                        is_rejoin,
                                    });
                                    if let Some(f) = file {
                                        *peer_file.write().await = Some(f);
                                        emit_file_comparison(&app, &local_file, &peer_file).await;
                                    }
                                }
                                SyncWireMessage::AuthError { .. } => {}
                                SyncWireMessage::Rename { display_name } => {
                                    peer_display_name = display_name.clone();
                                    emit_event(&app, SyncEventToFrontend::PeerRenamed { display_name });
                                }
                                SyncWireMessage::FileInfo { file } => {
                                    *peer_file.write().await = Some(file);
                                    emit_file_comparison(&app, &local_file, &peer_file).await;
                                }
                                SyncWireMessage::Control { action, position_secs, .. } => {
                                    let current_rtt = rtt_ms.load(Ordering::Relaxed);
                                    let one_way_secs = (current_rtt as f64 / 2.0) / 1000.0;
                                    let compensated_secs = match action {
                                        ControlAction::Play => position_secs + one_way_secs,
                                        _ => position_secs,
                                    };
                                    emit_event(
                                        &app,
                                        SyncEventToFrontend::RemoteControl {
                                            action,
                                            position_secs,
                                            compensated_secs,
                                        },
                                    );
                                }
                                SyncWireMessage::Heartbeat { position_secs, is_playing, .. } => {
                                    let current_rtt = rtt_ms.load(Ordering::Relaxed);
                                    emit_event(
                                        &app,
                                        SyncEventToFrontend::RemoteHeartbeat {
                                            position_secs,
                                            is_playing,
                                            rtt_ms: current_rtt,
                                        },
                                    );
                                }
                                SyncWireMessage::Chat { text, sent_at_ms } => {
                                    emit_event(
                                        &app,
                                        SyncEventToFrontend::ChatReceived {
                                            sender: peer_display_name.clone(),
                                            text,
                                            sent_at_ms,
                                        },
                                    );
                                }
                                SyncWireMessage::Typing { is_typing } => {
                                    emit_event(
                                        &app,
                                        SyncEventToFrontend::PeerTyping {
                                            sender: peer_display_name.clone(),
                                            is_typing,
                                        },
                                    );
                                }
                                SyncWireMessage::Ping { sent_at_ms } => {
                                    let _ = tx.try_send(SyncWireMessage::Pong {
                                        echoed_ms: sent_at_ms,
                                    });
                                }
                                SyncWireMessage::Pong { echoed_ms } => {
                                    let rtt = now_ms().saturating_sub(echoed_ms);
                                    rtt_ms.store(rtt, Ordering::Relaxed);
                                }
                                SyncWireMessage::Leave => {
                                    emit_disconnect_once(
                                        &app,
                                        &read_disc,
                                        "Friend left the room".to_string(),
                                    );
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }
        let _ = conn_shutdown_tx.send(true);
    });
}

#[tauri::command]
pub async fn list_active_rooms() -> Result<Vec<RoomListing>, String> {
    Ok(fetch_active_rooms().await)
}

#[tauri::command]
pub async fn host_room(
    app: AppHandle,
    state: State<'_, SyncManager>,
    display_name: String,
    password: String,
    file_path: Option<String>,
    duration_secs: Option<f64>,
    room_name_override: Option<String>,
) -> Result<String, String> {
    let pin = validate_pin(&password)?;
    state.close_existing().await;

    let initial_file = match file_path {
        Some(p) => Some(compute_file_fingerprint(&p, duration_secs.unwrap_or(0.0))?),
        None => None,
    };

    let endpoint = Endpoint::builder(presets::N0)
        .alpns(vec![CINEMAZ_ALPN.to_vec()])
        .bind()
        .await
        .map_err(|e| format!("Failed to start P2P host: {e}"))?;

    let _ = tokio::time::timeout(Duration::from_secs(4), endpoint.online()).await;

    let ticket = EndpointTicket::new(endpoint.addr()).encode_string();
    let custom_room_name = room_name_override
        .as_ref()
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    let room_name = room_name_override
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format_room_name(&display_name));
    let room_id: String = endpoint.id().to_string().chars().take(12).collect();
    let created_at = now_ms();

    let listing = Arc::new(RwLock::new(RoomListing {
        room_id,
        room_name: room_name.clone(),
        host_name: display_name.clone(),
        ticket: ticket.clone(),
        created_at_ms: created_at,
        updated_at_ms: created_at,
    }));

    let tx_slot: Arc<RwLock<Option<mpsc::Sender<SyncWireMessage>>>> = Arc::new(RwLock::new(None));
    let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
    let local_name = Arc::new(RwLock::new(display_name));
    let local_file = Arc::new(RwLock::new(initial_file.clone()));
    let peer_file = Arc::new(RwLock::new(None));
    let rtt_ms = Arc::new(AtomicU64::new(0));

    {
        let mut guard = state.session.lock().await;
        *guard = Some(ActiveSession {
            tx: tx_slot.clone(),
            shutdown_tx: shutdown_tx.clone(),
            endpoint: endpoint.clone(),
            local_name: local_name.clone(),
            local_file: local_file.clone(),
            peer_file: peer_file.clone(),
            listing: Some(listing.clone()),
            custom_room_name,
        });
    }

    spawn_room_advertiser(listing, shutdown_rx.clone());

    emit_event(
        &app,
        SyncEventToFrontend::RoomCreated {
            ticket: ticket.clone(),
            room_name,
        },
    );

    let accept_app = app.clone();
    let accept_ep = endpoint.clone();
    tokio::spawn(async move {
        let mut last_peer_name: Option<String> = None;

        loop {
            if *shutdown_rx.borrow() {
                break;
            }
            tokio::select! {
                _ = shutdown_rx.changed() => {
                    break;
                }
                incoming_opt = accept_ep.accept() => {
                    let Some(incoming) = incoming_opt else { break; };
                    let Ok(conn) = incoming.await else {
                        continue;
                    };
                    let Ok((mut send, recv)) = conn.accept_bi().await else {
                        continue;
                    };

                    let mut reader = BufReader::new(recv);
                    let mut first_line = String::new();
                    let read_res = tokio::time::timeout(
                        Duration::from_secs(5),
                        reader.read_line(&mut first_line),
                    )
                    .await;

                    let Ok(Ok(n)) = read_res else { continue; };
                    if n == 0 {
                        continue;
                    }
                    let Ok(SyncWireMessage::Hello {
                        display_name: guest_name,
                        file: guest_file,
                        password: guest_pin,
                        is_rejoin: guest_rejoin,
                        ..
                    }) = serde_json::from_str::<SyncWireMessage>(first_line.trim()) else {
                        continue;
                    };

                    if guest_pin.as_deref() != Some(pin.as_str()) {
                        let _ = write_wire_message(
                            &mut send,
                            &SyncWireMessage::AuthError {
                                message: "Incorrect password".to_string(),
                            },
                        )
                        .await;
                        let _ = send.finish();
                        tokio::time::sleep(Duration::from_millis(50)).await;
                        continue;
                    }

                    let hello = SyncWireMessage::Hello {
                        role: "host".to_string(),
                        display_name: local_name.read().await.clone(),
                        file: local_file.read().await.clone(),
                        password: None,
                        is_rejoin: false,
                    };
                    if write_wire_message(&mut send, &hello).await.is_err() {
                        continue;
                    }

                    let is_rejoin = guest_rejoin || last_peer_name.as_deref() == Some(guest_name.as_str());
                    last_peer_name = Some(guest_name.clone());

                    emit_event(
                        &accept_app,
                        SyncEventToFrontend::PeerConnected {
                            display_name: guest_name.clone(),
                            is_rejoin,
                        },
                    );
                    if let Some(f) = guest_file {
                        *peer_file.write().await = Some(f);
                        emit_file_comparison(&accept_app, &local_file, &peer_file).await;
                    } else {
                        *peer_file.write().await = None;
                    }

                    let (tx, rx) = mpsc::channel::<SyncWireMessage>(64);
                    let (conn_shutdown_tx, mut conn_shutdown_rx) = watch::channel(false);
                    *tx_slot.write().await = Some(tx.clone());

                    spawn_stream_loops(
                        accept_app.clone(),
                        conn,
                        send,
                        reader,
                        rx,
                        tx,
                        shutdown_rx.clone(),
                        conn_shutdown_rx.clone(),
                        conn_shutdown_tx,
                        local_file.clone(),
                        peer_file.clone(),
                        rtt_ms.clone(),
                        guest_name,
                    );

                    // Wait until this peer disconnects or the whole room shuts down
                    tokio::select! {
                        _ = shutdown_rx.changed() => break,
                        _ = conn_shutdown_rx.changed() => {
                            *tx_slot.write().await = None;
                            *peer_file.write().await = None;
                        }
                    }
                }
            }
        }
    });

    Ok(ticket)
}

#[tauri::command]
pub async fn join_room(
    app: AppHandle,
    state: State<'_, SyncManager>,
    ticket: String,
    password: String,
    display_name: String,
    file_path: Option<String>,
    duration_secs: Option<f64>,
    is_rejoin: Option<bool>,
) -> Result<(), String> {
    let pin = validate_pin(&password)?;
    state.close_existing().await;

    let parsed: EndpointTicket = ticket
        .trim()
        .parse()
        .map_err(|e| format!("Invalid room address: {e}"))?;
    let addr: EndpointAddr = parsed.into();

    let initial_file = match file_path {
        Some(p) => Some(compute_file_fingerprint(&p, duration_secs.unwrap_or(0.0))?),
        None => None,
    };

    let endpoint = Endpoint::bind(presets::N0)
        .await
        .map_err(|e| format!("Failed to initialize P2P client: {e}"))?;

    let conn = tokio::time::timeout(
        Duration::from_secs(12),
        endpoint.connect(addr, CINEMAZ_ALPN),
    )
    .await
    .map_err(|_| "Timed out connecting to friend's room".to_string())?
    .map_err(|e| format!("Could not connect to room: {e}"))?;

    let (mut send, recv) = conn
        .open_bi()
        .await
        .map_err(|e| format!("Failed to open sync stream: {e}"))?;

    let hello = SyncWireMessage::Hello {
        role: "guest".to_string(),
        display_name: display_name.clone(),
        file: initial_file.clone(),
        password: Some(pin),
        is_rejoin: is_rejoin.unwrap_or(false),
    };
    write_wire_message(&mut send, &hello).await?;

    let mut reader = BufReader::new(recv);
    let mut first_line = String::new();
    let n = tokio::time::timeout(Duration::from_secs(8), reader.read_line(&mut first_line))
        .await
        .map_err(|_| "Host did not respond in time".to_string())?
        .map_err(|e| format!("Connection closed during handshake: {e}"))?;

    if n == 0 {
        return Err("Host closed the connection".to_string());
    }

    let first_msg = serde_json::from_str::<SyncWireMessage>(first_line.trim())
        .map_err(|_| "Invalid response from host".to_string())?;

    let (host_name, host_file) = match first_msg {
        SyncWireMessage::AuthError { message } => {
            endpoint.close().await;
            return Err(message);
        }
        SyncWireMessage::Hello {
            display_name, file, ..
        } => (display_name, file),
        _ => {
            endpoint.close().await;
            return Err("Unexpected handshake from host".to_string());
        }
    };

    let (tx, rx) = mpsc::channel::<SyncWireMessage>(64);
    let tx_slot = Arc::new(RwLock::new(Some(tx.clone())));
    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let (conn_shutdown_tx, conn_shutdown_rx) = watch::channel(false);
    let local_name = Arc::new(RwLock::new(display_name));
    let local_file = Arc::new(RwLock::new(initial_file));
    let peer_file = Arc::new(RwLock::new(host_file.clone()));
    let rtt_ms = Arc::new(AtomicU64::new(0));

    {
        let mut guard = state.session.lock().await;
        *guard = Some(ActiveSession {
            tx: tx_slot,
            shutdown_tx,
            endpoint,
            local_name,
            local_file: local_file.clone(),
            peer_file: peer_file.clone(),
            listing: None,
            custom_room_name: false,
        });
    }

    emit_event(
        &app,
        SyncEventToFrontend::PeerConnected {
            display_name: host_name.clone(),
            is_rejoin: false,
        },
    );
    if host_file.is_some() {
        emit_file_comparison(&app, &local_file, &peer_file).await;
    }

    spawn_stream_loops(
        app,
        conn,
        send,
        reader,
        rx,
        tx,
        shutdown_rx,
        conn_shutdown_rx,
        conn_shutdown_tx,
        local_file,
        peer_file,
        rtt_ms,
        host_name,
    );

    Ok(())
}

#[tauri::command]
pub async fn update_display_name(
    state: State<'_, SyncManager>,
    display_name: String,
) -> Result<(), String> {
    let guard = state.session.lock().await;
    if let Some(sess) = guard.as_ref() {
        *sess.local_name.write().await = display_name.clone();
        if let Some(listing) = &sess.listing {
            let mut l = listing.write().await;
            l.host_name = display_name.clone();
            if !sess.custom_room_name {
                l.room_name = format_room_name(&display_name);
            }
        }
        if let Some(tx) = sess.tx.read().await.as_ref() {
            let _ = tx.try_send(SyncWireMessage::Rename { display_name });
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn update_local_file(
    app: AppHandle,
    state: State<'_, SyncManager>,
    file_path: String,
    duration_secs: f64,
) -> Result<(), String> {
    let fp = compute_file_fingerprint(&file_path, duration_secs)?;
    let guard = state.session.lock().await;
    if let Some(sess) = guard.as_ref() {
        *sess.local_file.write().await = Some(fp.clone());
        if let Some(tx) = sess.tx.read().await.as_ref() {
            let _ = tx.try_send(SyncWireMessage::FileInfo { file: fp });
        }
        emit_file_comparison(&app, &sess.local_file, &sess.peer_file).await;
    }
    Ok(())
}

#[tauri::command]
pub async fn send_control(
    state: State<'_, SyncManager>,
    action: ControlAction,
    position_secs: f64,
) -> Result<(), String> {
    let guard = state.session.lock().await;
    if let Some(sess) = guard.as_ref() {
        if let Some(tx) = sess.tx.read().await.as_ref() {
            let _ = tx.try_send(SyncWireMessage::Control {
                action,
                position_secs,
                sent_at_ms: now_ms(),
            });
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn send_heartbeat(
    state: State<'_, SyncManager>,
    position_secs: f64,
    is_playing: bool,
) -> Result<(), String> {
    let guard = state.session.lock().await;
    if let Some(sess) = guard.as_ref() {
        if let Some(tx) = sess.tx.read().await.as_ref() {
            let _ = tx.try_send(SyncWireMessage::Heartbeat {
                position_secs,
                is_playing,
                sent_at_ms: now_ms(),
            });
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn send_chat(
    state: State<'_, SyncManager>,
    text: String,
) -> Result<(), String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    let clipped: String = trimmed.chars().take(500).collect();
    let guard = state.session.lock().await;
    if let Some(sess) = guard.as_ref() {
        if let Some(tx) = sess.tx.read().await.as_ref() {
            let _ = tx.try_send(SyncWireMessage::Chat {
                text: clipped,
                sent_at_ms: now_ms(),
            });
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn send_typing(
    state: State<'_, SyncManager>,
    is_typing: bool,
) -> Result<(), String> {
    let guard = state.session.lock().await;
    if let Some(sess) = guard.as_ref() {
        if let Some(tx) = sess.tx.read().await.as_ref() {
            let _ = tx.try_send(SyncWireMessage::Typing { is_typing });
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn leave_room(state: State<'_, SyncManager>) -> Result<(), String> {
    state.close_existing().await;
    Ok(())
}
