uniffi::setup_scaffolding!();

mod discovery;

use discovery::{fetch_active_rooms, spawn_room_advertiser, RoomListing};
use iroh::{
    endpoint::{presets, Connection, RecvStream, SendStream},
    Endpoint, EndpointAddr,
};
use iroh_tickets::{endpoint::EndpointTicket, Ticket};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Condvar, Mutex, OnceLock,
};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::runtime::Runtime;
use tokio::sync::{mpsc, watch, Mutex as AsyncMutex, RwLock};

const CINEMAZ_ALPN: &[u8] = b"cinemaz/sync/1";
const CHUNK_SIZE: usize = 512 * 1024;
const PING_INTERVAL_MS: u64 = 400;
const READ_TIMEOUT_MS: u64 = 1500;

#[derive(Debug, uniffi::Error)]
pub enum CoreError {
    Message { msg: String },
}

impl std::fmt::Display for CoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CoreError::Message { msg } => write!(f, "{msg}"),
        }
    }
}

impl std::error::Error for CoreError {}

fn err(msg: impl Into<String>) -> CoreError {
    CoreError::Message { msg: msg.into() }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileFingerprint {
    pub file_name: String,
    pub file_size: u64,
    pub partial_hash: String,
    pub duration_secs: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ControlAction {
    Play,
    Pause,
    Seek,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum SyncWireMessage {
    Hello {
        role: String,
        display_name: String,
        file: Option<FileFingerprint>,
        #[serde(default)]
        password: Option<String>,
        #[serde(default)]
        is_rejoin: bool,
    },
    AuthError {
        message: String,
    },
    Rename {
        display_name: String,
    },
    FileInfo {
        file: FileFingerprint,
    },
    Control {
        action: ControlAction,
        position_secs: f64,
        sent_at_ms: u64,
    },
    Heartbeat {
        position_secs: f64,
        is_playing: bool,
        sent_at_ms: u64,
    },
    Chat {
        text: String,
        sent_at_ms: u64,
    },
    Typing {
        is_typing: bool,
    },
    Ping {
        sent_at_ms: u64,
    },
    Pong {
        echoed_ms: u64,
    },
    Leave,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", rename_all = "camelCase")]
enum SyncEventToFrontend {
    RoomCreated {
        ticket: String,
        room_name: String,
    },
    PeerConnected {
        display_name: String,
        is_rejoin: bool,
    },
    PeerRenamed {
        display_name: String,
    },
    PeerFileUpdated {
        file: FileFingerprint,
        is_match: bool,
        mismatch_reason: Option<String>,
        filename_differs: bool,
    },
    RemoteControl {
        action: ControlAction,
        position_secs: f64,
        compensated_secs: f64,
    },
    RemoteHeartbeat {
        position_secs: f64,
        is_playing: bool,
        rtt_ms: u64,
    },
    ChatReceived {
        sender: String,
        text: String,
        sent_at_ms: u64,
    },
    PeerTyping {
        sender: String,
        is_typing: bool,
    },
    PeerDisconnected {
        reason: String,
    },
    Error {
        message: String,
    },
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn runtime() -> &'static Runtime {
    static RT: OnceLock<Runtime> = OnceLock::new();
    RT.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("tokio runtime")
    })
}

struct EventQueue {
    queue: Mutex<VecDeque<String>>,
    cv: Condvar,
}

impl EventQueue {
    fn push(&self, event: SyncEventToFrontend) {
        if let Ok(json) = serde_json::to_string(&event) {
            let mut guard = self.queue.lock().unwrap();
            guard.push_back(json);
            self.cv.notify_one();
        }
    }

    fn pop_wait(&self, timeout_ms: u64) -> Option<String> {
        let mut guard = self.queue.lock().unwrap();
        if guard.is_empty() {
            let (g, _) = self
                .cv
                .wait_timeout(guard, Duration::from_millis(timeout_ms))
                .unwrap();
            guard = g;
        }
        guard.pop_front()
    }
}

fn events() -> &'static EventQueue {
    static EQ: OnceLock<EventQueue> = OnceLock::new();
    EQ.get_or_init(|| EventQueue {
        queue: Mutex::new(VecDeque::new()),
        cv: Condvar::new(),
    })
}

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

fn format_room_name(display_name: &str) -> String {
    let trimmed = display_name.trim();
    if trimmed.is_empty() {
        "Friend's room".to_string()
    } else {
        format!("{trimmed}'s room")
    }
}

fn validate_pin(password: &str) -> Result<String, CoreError> {
    let trimmed = password.trim();
    if trimmed.len() != 4 || !trimmed.chars().all(|c| c.is_ascii_digit()) {
        return Err(err("Password must be exactly 4 digits"));
    }
    Ok(trimmed.to_string())
}

fn emit_disconnect_once(flag: &AtomicBool, reason: String) {
    if !flag.swap(true, Ordering::SeqCst) {
        events().push(SyncEventToFrontend::PeerDisconnected { reason });
    }
}

async fn write_wire_message(send: &mut SendStream, msg: &SyncWireMessage) -> Result<(), String> {
    let mut line = serde_json::to_string(msg).map_err(|e| format!("Serialize error: {e}"))?;
    line.push('\n');
    send.write_all(line.as_bytes())
        .await
        .map_err(|e| format!("Send failed: {e}"))
}

fn session_holder() -> &'static AsyncMutex<Option<ActiveSession>> {
    static SESS: OnceLock<AsyncMutex<Option<ActiveSession>>> = OnceLock::new();
    SESS.get_or_init(|| AsyncMutex::new(None))
}

async fn close_existing_session() {
    let existing = {
        let mut guard = session_holder().lock().await;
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

fn hash_file(mut file: File, file_name: String, duration_secs: f64) -> Result<FileFingerprint, String> {
    let file_size = file
        .metadata()
        .map_err(|e| format!("Cannot read file metadata: {e}"))?
        .len();

    let mut hasher = blake3::Hasher::new();
    hasher.update(&file_size.to_le_bytes());

    let mut buf = vec![0u8; CHUNK_SIZE];
    let head_read = file
        .read(&mut buf)
        .map_err(|e| format!("Failed reading file header: {e}"))?;
    hasher.update(&buf[..head_read]);

    if file_size > CHUNK_SIZE as u64 {
        let tail_start = file_size.saturating_sub(CHUNK_SIZE as u64);
        file.seek(SeekFrom::Start(tail_start))
            .map_err(|e| format!("Failed seeking file tail: {e}"))?;
        let tail_read = file
            .read(&mut buf)
            .map_err(|e| format!("Failed reading file tail: {e}"))?;
        hasher.update(&buf[..tail_read]);
    }

    Ok(FileFingerprint {
        file_name,
        file_size,
        partial_hash: hasher.finalize().to_hex().to_string(),
        duration_secs,
    })
}

fn format_runtime(secs: f64) -> String {
    let total = secs.max(0.0).round() as u64;
    let h = total / 3600;
    let m = (total % 3600) / 60;
    let s = total % 60;
    if h > 0 {
        format!("{h}h {m:02}m {s:02}s")
    } else {
        format!("{m}m {s:02}s")
    }
}

fn compare_files(local: &FileFingerprint, peer: &FileFingerprint) -> (bool, Option<String>, bool) {
    let name_differs = local.file_name != peer.file_name;

    if local.partial_hash == peer.partial_hash && local.file_size == peer.file_size {
        let msg = if name_differs {
            Some("File name is different, but movie matches — ready!".to_string())
        } else {
            None
        };
        return (true, msg, name_differs);
    }

    if local.duration_secs > 1.0 && peer.duration_secs > 1.0 {
        let diff = (local.duration_secs - peer.duration_secs).abs();
        if diff <= 2.0 {
            let msg = if name_differs {
                Some("File name is different, length matches — ready to sync!".to_string())
            } else {
                Some("Different quality/encode, same length — ready to sync".to_string())
            };
            return (true, msg, name_differs);
        }

        return (
            false,
            Some(format!(
                "File mismatch: yours is {} vs friend's {}",
                format_runtime(local.duration_secs),
                format_runtime(peer.duration_secs)
            )),
            name_differs,
        );
    }

    (
        false,
        Some("File mismatch: please select the exact same movie".to_string()),
        name_differs,
    )
}

async fn emit_file_comparison(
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
        events().push(SyncEventToFrontend::PeerFileUpdated {
            file: peer.clone(),
            is_match,
            mismatch_reason,
            filename_differs,
        });
    }
}

fn spawn_stream_loops(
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
    let write_disc = disconnected_emitted.clone();
    tokio::spawn(async move {
        let mut ping_interval = tokio::time::interval(Duration::from_millis(PING_INTERVAL_MS));
        ping_interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            tokio::select! {
                _ = write_session_shutdown.changed() => break,
                _ = write_conn_shutdown.changed() => break,
                maybe_msg = rx.recv() => {
                    let Some(msg) = maybe_msg else { break; };
                    if let Err(e) = write_wire_message(&mut send, &msg).await {
                        emit_disconnect_once(&write_disc, e);
                        break;
                    }
                }
                _ = ping_interval.tick() => {
                    let ping = SyncWireMessage::Ping { sent_at_ms: now_ms() };
                    if write_wire_message(&mut send, &ping).await.is_err() {
                        emit_disconnect_once(&write_disc, "Connection lost".to_string());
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
                _ = session_shutdown_rx.changed() => break,
                _ = conn_shutdown_rx.changed() => break,
                _ = conn.closed() => {
                    emit_disconnect_once(&read_disc, "Friend disconnected".to_string());
                    break;
                }
                res = tokio::time::timeout(
                    Duration::from_millis(READ_TIMEOUT_MS),
                    reader.read_line(&mut line),
                ) => {
                    match res {
                        Err(_) => {
                            emit_disconnect_once(
                                &read_disc,
                                "Connection timed out (network dropped)".to_string(),
                            );
                            break;
                        }
                        Ok(Ok(0)) => {
                            emit_disconnect_once(&read_disc, "Friend left the room".to_string());
                            break;
                        }
                        Ok(Err(e)) => {
                            emit_disconnect_once(&read_disc, format!("Connection lost: {e}"));
                            break;
                        }
                        Ok(Ok(_)) => {
                            let trimmed = line.trim();
                            if trimmed.is_empty() { continue; }
                            let Ok(msg) = serde_json::from_str::<SyncWireMessage>(trimmed) else { continue; };

                            match msg {
                                SyncWireMessage::Hello { display_name, file, is_rejoin, .. } => {
                                    peer_display_name = display_name.clone();
                                    events().push(SyncEventToFrontend::PeerConnected {
                                        display_name,
                                        is_rejoin,
                                    });
                                    if let Some(f) = file {
                                        *peer_file.write().await = Some(f);
                                        emit_file_comparison(&local_file, &peer_file).await;
                                    }
                                }
                                SyncWireMessage::AuthError { .. } => {}
                                SyncWireMessage::Rename { display_name } => {
                                    peer_display_name = display_name.clone();
                                    events().push(SyncEventToFrontend::PeerRenamed { display_name });
                                }
                                SyncWireMessage::FileInfo { file } => {
                                    *peer_file.write().await = Some(file);
                                    emit_file_comparison(&local_file, &peer_file).await;
                                }
                                SyncWireMessage::Control { action, position_secs, .. } => {
                                    let current_rtt = rtt_ms.load(Ordering::Relaxed);
                                    let one_way_secs = (current_rtt as f64 / 2.0) / 1000.0;
                                    let compensated_secs = match action {
                                        ControlAction::Play => position_secs + one_way_secs,
                                        _ => position_secs,
                                    };
                                    events().push(SyncEventToFrontend::RemoteControl {
                                        action,
                                        position_secs,
                                        compensated_secs,
                                    });
                                }
                                SyncWireMessage::Heartbeat { position_secs, is_playing, .. } => {
                                    let current_rtt = rtt_ms.load(Ordering::Relaxed);
                                    events().push(SyncEventToFrontend::RemoteHeartbeat {
                                        position_secs,
                                        is_playing,
                                        rtt_ms: current_rtt,
                                    });
                                }
                                SyncWireMessage::Chat { text, sent_at_ms } => {
                                    events().push(SyncEventToFrontend::ChatReceived {
                                        sender: peer_display_name.clone(),
                                        text,
                                        sent_at_ms,
                                    });
                                }
                                SyncWireMessage::Typing { is_typing } => {
                                    events().push(SyncEventToFrontend::PeerTyping {
                                        sender: peer_display_name.clone(),
                                        is_typing,
                                    });
                                }
                                SyncWireMessage::Ping { sent_at_ms } => {
                                    let _ = tx.try_send(SyncWireMessage::Pong { echoed_ms: sent_at_ms });
                                }
                                SyncWireMessage::Pong { echoed_ms } => {
                                    let rtt = now_ms().saturating_sub(echoed_ms);
                                    rtt_ms.store(rtt, Ordering::Relaxed);
                                }
                                SyncWireMessage::Leave => {
                                    emit_disconnect_once(&read_disc, "Friend left the room".to_string());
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

#[uniffi::export]
pub fn next_sync_event_json(timeout_ms: u64) -> Option<String> {
    events().pop_wait(timeout_ms)
}

#[uniffi::export]
pub fn compute_fingerprint_fd(fd: i32, file_name: String, duration_secs: f64) -> Result<String, CoreError> {
    #[cfg(unix)]
    {
        use std::os::fd::FromRawFd;
        let file = unsafe { File::from_raw_fd(fd) };
        let fp = hash_file(file, file_name, duration_secs).map_err(err)?;
        serde_json::to_string(&fp).map_err(|e| err(e.to_string()))
    }
    #[cfg(not(unix))]
    {
        let _ = (fd, file_name, duration_secs);
        Err(err("FD hashing is only used on Android/Unix"))
    }
}

#[uniffi::export]
pub fn list_active_rooms_json() -> String {
    runtime().block_on(async {
        let rooms = fetch_active_rooms().await;
        serde_json::to_string(&rooms).unwrap_or_else(|_| "[]".to_string())
    })
}

#[uniffi::export]
pub fn host_room(
    display_name: String,
    password: String,
    fingerprint_json: Option<String>,
    room_name_override: Option<String>,
) -> Result<String, CoreError> {
    let pin = validate_pin(&password)?;
    runtime().block_on(async {
        close_existing_session().await;

        let initial_file: Option<FileFingerprint> = match fingerprint_json {
            Some(j) => Some(serde_json::from_str(&j).map_err(|e| err(e.to_string()))?),
            None => None,
        };

        let endpoint = Endpoint::builder(presets::N0)
            .alpns(vec![CINEMAZ_ALPN.to_vec()])
            .bind()
            .await
            .map_err(|e| err(format!("Failed to start P2P host: {e}")))?;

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
        let local_file = Arc::new(RwLock::new(initial_file));
        let peer_file = Arc::new(RwLock::new(None));
        let rtt_ms = Arc::new(AtomicU64::new(0));

        {
            let mut guard = session_holder().lock().await;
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

        events().push(SyncEventToFrontend::RoomCreated {
            ticket: ticket.clone(),
            room_name,
        });

        let accept_ep = endpoint.clone();
        tokio::spawn(async move {
            let mut last_peer_name: Option<String> = None;
            loop {
                if *shutdown_rx.borrow() {
                    break;
                }
                tokio::select! {
                    _ = shutdown_rx.changed() => break,
                    incoming_opt = accept_ep.accept() => {
                        let Some(incoming) = incoming_opt else { break; };
                        let Ok(conn) = incoming.await else { continue; };
                        let Ok((mut send, recv)) = conn.accept_bi().await else { continue; };

                        let mut reader = BufReader::new(recv);
                        let mut first_line = String::new();
                        let read_res = tokio::time::timeout(
                            Duration::from_secs(5),
                            reader.read_line(&mut first_line),
                        )
                        .await;
                        let Ok(Ok(n)) = read_res else { continue; };
                        if n == 0 { continue; }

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

                        events().push(SyncEventToFrontend::PeerConnected {
                            display_name: guest_name.clone(),
                            is_rejoin,
                        });
                        if let Some(f) = guest_file {
                            *peer_file.write().await = Some(f);
                            emit_file_comparison(&local_file, &peer_file).await;
                        } else {
                            *peer_file.write().await = None;
                        }

                        let (tx, rx) = mpsc::channel::<SyncWireMessage>(64);
                        let (conn_shutdown_tx, mut conn_shutdown_rx) = watch::channel(false);
                        *tx_slot.write().await = Some(tx.clone());

                        spawn_stream_loops(
                            conn, send, reader, rx, tx,
                            shutdown_rx.clone(), conn_shutdown_rx.clone(), conn_shutdown_tx,
                            local_file.clone(), peer_file.clone(), rtt_ms.clone(), guest_name,
                        );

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
    })
}

#[uniffi::export]
pub fn join_room(
    ticket: String,
    password: String,
    display_name: String,
    fingerprint_json: Option<String>,
    is_rejoin: bool,
) -> Result<(), CoreError> {
    let pin = validate_pin(&password)?;
    runtime().block_on(async {
        close_existing_session().await;

        let parsed: EndpointTicket = ticket
            .trim()
            .parse()
            .map_err(|e| err(format!("Invalid room address: {e}")))?;
        let addr: EndpointAddr = parsed.into();

        let initial_file: Option<FileFingerprint> = match fingerprint_json {
            Some(j) => Some(serde_json::from_str(&j).map_err(|e| err(e.to_string()))?),
            None => None,
        };

        let endpoint = Endpoint::bind(presets::N0)
            .await
            .map_err(|e| err(format!("Failed to start P2P client: {e}")))?;

        let conn = tokio::time::timeout(
            Duration::from_secs(12),
            endpoint.connect(addr, CINEMAZ_ALPN),
        )
        .await
        .map_err(|_| err("Timed out connecting to friend's room"))?
        .map_err(|e| err(format!("Could not connect to room: {e}")))?;

        let (mut send, recv) = conn
            .open_bi()
            .await
            .map_err(|e| err(format!("Failed to open sync stream: {e}")))?;

        let hello = SyncWireMessage::Hello {
            role: "guest".to_string(),
            display_name: display_name.clone(),
            file: initial_file.clone(),
            password: Some(pin),
            is_rejoin,
        };
        write_wire_message(&mut send, &hello).await.map_err(err)?;

        let mut reader = BufReader::new(recv);
        let mut first_line = String::new();
        let n = tokio::time::timeout(Duration::from_secs(8), reader.read_line(&mut first_line))
            .await
            .map_err(|_| err("Host did not respond in time"))?
            .map_err(|e| err(format!("Connection closed during handshake: {e}")))?;
        if n == 0 {
            return Err(err("Host closed the connection"));
        }

        let first_msg = serde_json::from_str::<SyncWireMessage>(first_line.trim())
            .map_err(|_| err("Invalid response from host"))?;
        let (host_name, host_file) = match first_msg {
            SyncWireMessage::AuthError { message } => {
                endpoint.close().await;
                return Err(err(message));
            }
            SyncWireMessage::Hello { display_name, file, .. } => (display_name, file),
            _ => {
                endpoint.close().await;
                return Err(err("Unexpected handshake from host"));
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
            let mut guard = session_holder().lock().await;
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

        events().push(SyncEventToFrontend::PeerConnected {
            display_name: host_name.clone(),
            is_rejoin: false,
        });
        if host_file.is_some() {
            emit_file_comparison(&local_file, &peer_file).await;
        }

        spawn_stream_loops(
            conn, send, reader, rx, tx,
            shutdown_rx, conn_shutdown_rx, conn_shutdown_tx,
            local_file, peer_file, rtt_ms, host_name,
        );

        Ok(())
    })
}

#[uniffi::export]
pub fn update_local_file_json(fingerprint_json: String) -> Result<(), CoreError> {
    let fp: FileFingerprint = serde_json::from_str(&fingerprint_json).map_err(|e| err(e.to_string()))?;
    runtime().block_on(async {
        let guard = session_holder().lock().await;
        if let Some(sess) = guard.as_ref() {
            *sess.local_file.write().await = Some(fp.clone());
            if let Some(tx) = sess.tx.read().await.as_ref() {
                let _ = tx.try_send(SyncWireMessage::FileInfo { file: fp });
            }
            emit_file_comparison(&sess.local_file, &sess.peer_file).await;
        }
    });
    Ok(())
}

#[uniffi::export]
pub fn update_display_name(display_name: String) {
    runtime().block_on(async {
        let guard = session_holder().lock().await;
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
    });
}

#[uniffi::export]
pub fn send_control(action: String, position_secs: f64) {
    let act = match action.as_str() {
        "play" => ControlAction::Play,
        "pause" => ControlAction::Pause,
        _ => ControlAction::Seek,
    };
    runtime().block_on(async {
        let guard = session_holder().lock().await;
        if let Some(sess) = guard.as_ref() {
            if let Some(tx) = sess.tx.read().await.as_ref() {
                let _ = tx.try_send(SyncWireMessage::Control {
                    action: act,
                    position_secs,
                    sent_at_ms: now_ms(),
                });
            }
        }
    });
}

#[uniffi::export]
pub fn send_heartbeat(position_secs: f64, is_playing: bool) {
    runtime().block_on(async {
        let guard = session_holder().lock().await;
        if let Some(sess) = guard.as_ref() {
            if let Some(tx) = sess.tx.read().await.as_ref() {
                let _ = tx.try_send(SyncWireMessage::Heartbeat {
                    position_secs,
                    is_playing,
                    sent_at_ms: now_ms(),
                });
            }
        }
    });
}

#[uniffi::export]
pub fn send_chat(text: String) {
    let trimmed = text.trim();
    if trimmed.is_empty() { return; }
    let clipped: String = trimmed.chars().take(500).collect();
    runtime().block_on(async {
        let guard = session_holder().lock().await;
        if let Some(sess) = guard.as_ref() {
            if let Some(tx) = sess.tx.read().await.as_ref() {
                let _ = tx.try_send(SyncWireMessage::Chat {
                    text: clipped,
                    sent_at_ms: now_ms(),
                });
            }
        }
    });
}

#[uniffi::export]
pub fn send_typing(is_typing: bool) {
    runtime().block_on(async {
        let guard = session_holder().lock().await;
        if let Some(sess) = guard.as_ref() {
            if let Some(tx) = sess.tx.read().await.as_ref() {
                let _ = tx.try_send(SyncWireMessage::Typing { is_typing });
            }
        }
    });
}

#[uniffi::export]
pub fn leave_room() {
    runtime().block_on(close_existing_session());
}