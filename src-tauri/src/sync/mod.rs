pub mod protocol;

use crate::player::{compare_files, compute_file_fingerprint, FileFingerprint};
use iroh::{
    endpoint::{presets, RecvStream, SendStream},
    Endpoint, EndpointAddr,
};
use iroh_tickets::{endpoint::EndpointTicket, Ticket};
use protocol::{now_ms, ControlAction, SyncEventToFrontend, SyncWireMessage, CINEMAZ_ALPN};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::{mpsc, watch, Mutex, RwLock};

struct ActiveSession {
    tx: mpsc::Sender<SyncWireMessage>,
    shutdown_tx: watch::Sender<bool>,
    endpoint: Endpoint,
    local_name: Arc<RwLock<String>>,
    local_file: Arc<RwLock<Option<FileFingerprint>>>,
    peer_file: Arc<RwLock<Option<FileFingerprint>>>,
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
            let _ = sess.tx.try_send(SyncWireMessage::Leave);
            tokio::time::sleep(Duration::from_millis(60)).await;
            let _ = sess.shutdown_tx.send(true);
            sess.endpoint.close().await;
        }
    }
}

fn emit_event(app: &AppHandle, event: SyncEventToFrontend) {
    let _ = app.emit("sync-event", event);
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
    mut send: SendStream,
    recv: RecvStream,
    mut rx: mpsc::Receiver<SyncWireMessage>,
    tx: mpsc::Sender<SyncWireMessage>,
    mut shutdown_rx: watch::Receiver<bool>,
    shutdown_tx: watch::Sender<bool>,
    local_file: Arc<RwLock<Option<FileFingerprint>>>,
    peer_file: Arc<RwLock<Option<FileFingerprint>>>,
    rtt_ms: Arc<AtomicU64>,
) {
    let mut write_shutdown = shutdown_rx.clone();
    let write_app = app.clone();
    tokio::spawn(async move {
        let mut ping_interval = tokio::time::interval(Duration::from_secs(3));
        ping_interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            tokio::select! {
                _ = write_shutdown.changed() => {
                    break;
                }
                maybe_msg = rx.recv() => {
                    let Some(msg) = maybe_msg else { break; };
                    match serde_json::to_string(&msg) {
                        Ok(mut line) => {
                            line.push('\n');
                            if let Err(e) = send.write_all(line.as_bytes()).await {
                                emit_event(&write_app, SyncEventToFrontend::PeerDisconnected {
                                    reason: format!("Send failed: {e}"),
                                });
                                break;
                            }
                        }
                        Err(e) => {
                            emit_event(&write_app, SyncEventToFrontend::Error {
                                message: format!("Serialize error: {e}"),
                            });
                        }
                    }
                }
                _ = ping_interval.tick() => {
                    let ping = SyncWireMessage::Ping { sent_at_ms: now_ms() };
                    if let Ok(mut line) = serde_json::to_string(&ping) {
                        line.push('\n');
                        if send.write_all(line.as_bytes()).await.is_err() {
                            break;
                        }
                    }
                }
            }
        }
        let _ = send.finish();
    });

    tokio::spawn(async move {
        let mut reader = BufReader::new(recv);
        let mut line = String::new();
        let mut peer_display_name = "Friend".to_string();

        loop {
            line.clear();
            tokio::select! {
                _ = shutdown_rx.changed() => {
                    break;
                }
                res = tokio::time::timeout(Duration::from_secs(8), reader.read_line(&mut line)) => {
                    match res {
                        Err(_) => {
                            emit_event(&app, SyncEventToFrontend::PeerDisconnected {
                                reason: "Connection timed out (network dropped)".to_string(),
                            });
                            break;
                        }
                        Ok(Ok(0)) => {
                            emit_event(&app, SyncEventToFrontend::PeerDisconnected {
                                reason: "Friend left the room".to_string(),
                            });
                            break;
                        }
                        Ok(Err(e)) => {
                            emit_event(&app, SyncEventToFrontend::PeerDisconnected {
                                reason: format!("Connection lost: {e}"),
                            });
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
                                SyncWireMessage::Hello { display_name, file, .. } => {
                                    peer_display_name = display_name.clone();
                                    emit_event(&app, SyncEventToFrontend::PeerConnected { display_name });
                                    if let Some(f) = file {
                                        *peer_file.write().await = Some(f);
                                        emit_file_comparison(&app, &local_file, &peer_file).await;
                                    }
                                }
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
                                    emit_event(&app, SyncEventToFrontend::PeerDisconnected {
                                        reason: "Friend left the room".to_string(),
                                    });
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }
        let _ = shutdown_tx.send(true);
    });
}

#[tauri::command]
pub async fn host_room(
    app: AppHandle,
    state: State<'_, SyncManager>,
    display_name: String,
    file_path: Option<String>,
    duration_secs: Option<f64>,
) -> Result<String, String> {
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

    let (tx, rx) = mpsc::channel::<SyncWireMessage>(64);
    let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
    let local_name = Arc::new(RwLock::new(display_name));
    let local_file = Arc::new(RwLock::new(initial_file.clone()));
    let peer_file = Arc::new(RwLock::new(None));
    let rtt_ms = Arc::new(AtomicU64::new(0));

    {
        let mut guard = state.session.lock().await;
        *guard = Some(ActiveSession {
            tx: tx.clone(),
            shutdown_tx: shutdown_tx.clone(),
            endpoint: endpoint.clone(),
            local_name: local_name.clone(),
            local_file: local_file.clone(),
            peer_file: peer_file.clone(),
        });
    }

    emit_event(
        &app,
        SyncEventToFrontend::RoomCreated {
            ticket: ticket.clone(),
        },
    );

    let accept_app = app.clone();
    let accept_ep = endpoint.clone();
    tokio::spawn(async move {
        let mut rx_opt = Some(rx);
        tokio::select! {
            _ = shutdown_rx.changed() => {}
            incoming_opt = accept_ep.accept() => {
                let Some(incoming) = incoming_opt else { return; };
                match incoming.await {
                    Ok(conn) => {
                        match conn.accept_bi().await {
                            Ok((send, recv)) => {
                                let hello = SyncWireMessage::Hello {
                                    role: "host".to_string(),
                                    display_name: local_name.read().await.clone(),
                                    file: local_file.read().await.clone(),
                                };
                                let _ = tx.send(hello).await;

                                if let Some(rx_taken) = rx_opt.take() {
                                    spawn_stream_loops(
                                        accept_app,
                                        send,
                                        recv,
                                        rx_taken,
                                        tx,
                                        shutdown_rx,
                                        shutdown_tx,
                                        local_file,
                                        peer_file,
                                        rtt_ms,
                                    );
                                }
                            }
                            Err(e) => {
                                emit_event(&accept_app, SyncEventToFrontend::Error {
                                    message: format!("Stream accept failed: {e}"),
                                });
                            }
                        }
                    }
                    Err(e) => {
                        emit_event(&accept_app, SyncEventToFrontend::Error {
                            message: format!("Incoming peer failed: {e}"),
                        });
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
    display_name: String,
    file_path: Option<String>,
    duration_secs: Option<f64>,
) -> Result<(), String> {
    state.close_existing().await;

    let parsed: EndpointTicket = ticket
        .trim()
        .parse()
        .map_err(|e| format!("Invalid CinemaZ invite code: {e}"))?;
    let addr: EndpointAddr = parsed.into();

    let initial_file = match file_path {
        Some(p) => Some(compute_file_fingerprint(&p, duration_secs.unwrap_or(0.0))?),
        None => None,
    };

    let endpoint = Endpoint::bind(presets::N0)
        .await
        .map_err(|e| format!("Failed to initialize P2P client: {e}"))?;

    let conn = tokio::time::timeout(
        Duration::from_secs(15),
        endpoint.connect(addr, CINEMAZ_ALPN),
    )
    .await
    .map_err(|_| "Timed out connecting to friend's room".to_string())?
    .map_err(|e| format!("Could not connect to room: {e}"))?;

    let (send, recv) = conn
        .open_bi()
        .await
        .map_err(|e| format!("Failed to open sync stream: {e}"))?;

    let (tx, rx) = mpsc::channel::<SyncWireMessage>(64);
    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let local_name = Arc::new(RwLock::new(display_name.clone()));
    let local_file = Arc::new(RwLock::new(initial_file.clone()));
    let peer_file = Arc::new(RwLock::new(None));
    let rtt_ms = Arc::new(AtomicU64::new(0));

    {
        let mut guard = state.session.lock().await;
        *guard = Some(ActiveSession {
            tx: tx.clone(),
            shutdown_tx: shutdown_tx.clone(),
            endpoint,
            local_name,
            local_file: local_file.clone(),
            peer_file: peer_file.clone(),
        });
    }

    let hello = SyncWireMessage::Hello {
        role: "guest".to_string(),
        display_name,
        file: initial_file,
    };
    let _ = tx.send(hello).await;

    spawn_stream_loops(
        app,
        send,
        recv,
        rx,
        tx,
        shutdown_rx,
        shutdown_tx,
        local_file,
        peer_file,
        rtt_ms,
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
        let _ = sess.tx.try_send(SyncWireMessage::Rename { display_name });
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
        let _ = sess.tx.try_send(SyncWireMessage::FileInfo { file: fp });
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
        let _ = sess.tx.try_send(SyncWireMessage::Control {
            action,
            position_secs,
            sent_at_ms: now_ms(),
        });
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
        let _ = sess.tx.try_send(SyncWireMessage::Heartbeat {
            position_secs,
            is_playing,
            sent_at_ms: now_ms(),
        });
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
        let _ = sess.tx.try_send(SyncWireMessage::Chat {
            text: clipped,
            sent_at_ms: now_ms(),
        });
    }
    Ok(())
}

#[tauri::command]
pub async fn leave_room(state: State<'_, SyncManager>) -> Result<(), String> {
    state.close_existing().await;
    Ok(())
}