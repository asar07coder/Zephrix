use axum::{
    body::Body,
    extract::{DefaultBodyLimit, Query, State as AxumState},
    http::StatusCode,
    response::{Html, IntoResponse},
    routing::{get, post},
    Json, Router,
};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use socket2::{Domain, Protocol, Socket, Type};
use std::{
    collections::{HashMap, HashSet},
    net::{Ipv4Addr, SocketAddr, SocketAddrV4, UdpSocket as StdUdpSocket},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{io::AsyncWriteExt, sync::oneshot};
use tokio_util::io::ReaderStream;
use tower_http::cors::CorsLayer;
use uuid::Uuid;

const LAN_PORT: u16 = 53317;
const MULTICAST_ADDR: Ipv4Addr = Ipv4Addr::new(224, 0, 0, 167);
const EVENT_CHANNEL: &str = "zephrix://lan-event";

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn current_os() -> &'static str {
    match std::env::consts::OS {
        "android" => "android",
        "windows" => "windows",
        "macos" => "macos",
        _ => "linux",
    }
}

fn default_device_name() -> String {
    if cfg!(target_os = "android") {
        "Android Phone".to_string()
    } else if let Ok(name) = std::env::var("COMPUTERNAME") {
        if !name.trim().is_empty() {
            return name;
        }
        "Zephrix-PC".to_string()
    } else if let Ok(name) = std::env::var("HOSTNAME") {
        if !name.trim().is_empty() {
            return name;
        }
        "Zephrix-PC".to_string()
    } else {
        "Zephrix-PC".to_string()
    }
}

fn detect_local_ipv4() -> Ipv4Addr {
    for target in [
        "192.168.1.1:80",
        "192.168.43.1:80",
        "192.168.137.1:80",
        "10.0.0.1:80",
        "8.8.8.8:80",
    ] {
        if let Ok(sock) = StdUdpSocket::bind("0.0.0.0:0") {
            if sock.connect(target).is_ok() {
                if let Ok(SocketAddr::V4(addr)) = sock.local_addr() {
                    let ip = *addr.ip();
                    if !ip.is_loopback() && !ip.is_unspecified() {
                        return ip;
                    }
                }
            }
        }
    }
    Ipv4Addr::new(127, 0, 0, 1)
}

fn sanitize_filename(raw: &str) -> String {
    let decoded = urlencoding::decode(raw)
        .map(|c| c.into_owned())
        .unwrap_or_else(|_| raw.to_string());
    let base = Path::new(&decoded)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("zephrix_file.bin");
    let cleaned: String = base
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            _ => c,
        })
        .collect();
    if cleaned.trim().is_empty() {
        "zephrix_file.bin".to_string()
    } else {
        cleaned
    }
}

fn resolve_save_path(app: &AppHandle, file_name: &str) -> Result<PathBuf, String> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    #[cfg(target_os = "android")]
    {
        candidates.push(PathBuf::from("/storage/emulated/0/Download/Zephrix"));
    }
    if let Ok(dl) = app.path().download_dir() {
        candidates.push(dl.join("Zephrix"));
    }
    if let Ok(data) = app.path().app_data_dir() {
        candidates.push(data.join("Zephrix"));
    }

    for dir in candidates {
        if std::fs::create_dir_all(&dir).is_ok() {
            let mut dest = dir.join(file_name);
            if dest.exists() {
                let stem = dest
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("file")
                    .to_string();
                let ext = dest
                    .extension()
                    .and_then(|s| s.to_str())
                    .map(|e| format!(".{}", e))
                    .unwrap_or_default();
                dest = dir.join(format!("{}_{}{}", stem, now_ms() % 100000, ext));
            }
            if std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&dest)
                .is_ok()
            {
                let _ = std::fs::remove_file(&dest);
                return Ok(dest);
            }
        }
    }
    Err("Could not access Downloads or app storage directory.".to_string())
}

fn collect_native_files(paths: &[String]) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut stack: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    while let Some(p) = stack.pop() {
        if p.is_file() {
            out.push(p);
        } else if p.is_dir() {
            if let Ok(entries) = std::fs::read_dir(&p) {
                for entry in entries.flatten() {
                    stack.push(entry.path());
                }
            }
        }
    }
    out
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanDevice {
    pub id: String,
    pub name: String,
    pub os: String,
    pub ip: String,
    pub port: u16,
    pub signal_strength: u8,
    pub latency_ms: u64,
    pub auto_accept: bool,
    pub online: bool,
    pub last_seen_at: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferSession {
    pub id: String,
    pub direction: String,
    pub peer_id: String,
    pub peer_name: String,
    pub file_name: String,
    pub file_count: usize,
    pub transferred_bytes: u64,
    pub total_bytes: u64,
    pub speed_mbps: f64,
    pub speed_history: Vec<f64>,
    pub progress_percent: u8,
    pub eta_seconds: f64,
    pub status: String,
    pub started_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryRecord {
    pub id: String,
    pub file_name: String,
    pub file_count: usize,
    pub size_bytes: u64,
    pub direction: String,
    pub peer_name: String,
    pub timestamp: u64,
    pub sha256: String,
    pub verified: bool,
    pub avg_speed_mbps: f64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardItem {
    pub id: String,
    pub text: String,
    pub direction: String,
    pub peer_name: String,
    pub timestamp: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IncomingFileOffer {
    pub id: String,
    pub peer_id: String,
    pub peer_name: String,
    pub peer_os: String,
    pub file_name: String,
    pub file_count: usize,
    pub total_bytes: u64,
    pub created_at: u64,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum LanEvent {
    DevicesUpdated {
        devices: Vec<LanDevice>,
    },
    ScanStarted,
    ScanFinished {
        devices: Vec<LanDevice>,
    },
    TransferProgress {
        session: TransferSession,
    },
    TransferCompleted {
        session: TransferSession,
        record: HistoryRecord,
    },
    TransferCancelled {
        #[serde(rename = "transferId")]
        transfer_id: String,
    },
    ClipboardReceived {
        item: ClipboardItem,
    },
    ClipboardSent {
        item: ClipboardItem,
    },
    IncomingFileOffer {
        offer: IncomingFileOffer,
    },
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiscoveryBeacon {
    magic: String,
    id: String,
    name: String,
    os: String,
    port: u16,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfoResponse {
    pub local_ip: String,
    pub port: u16,
    pub device_id: String,
    pub device_name: String,
    pub pairing_pin: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OfferRequest {
    offer_id: String,
    peer_id: String,
    peer_name: String,
    peer_os: String,
    file_name: String,
    file_count: usize,
    total_bytes: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfferDecisionResponse {
    pub accepted: bool,
    pub transfer_id: String,
    pub target_url: String,
    pub peer_id: String,
    pub peer_name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClipboardPayload {
    peer_name: String,
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UploadQuery {
    transfer_id: Option<String>,
    file_name: String,
    file_count: Option<usize>,
    total_bytes: Option<u64>,
    peer_id: Option<String>,
    peer_name: Option<String>,
}

struct LanState {
    app: AppHandle,
    device_id: String,
    pairing_pin: String,
    device_name: Mutex<String>,
    require_manual_approval: Mutex<bool>,
    devices: Mutex<HashMap<String, LanDevice>>,
    auto_accept_ids: Mutex<HashSet<String>>,
    pending_offers: Mutex<HashMap<String, oneshot::Sender<bool>>>,
    cancellations: Mutex<HashMap<String, Arc<AtomicBool>>>,
    http_client: reqwest::Client,
}

impl LanState {
    fn emit_event(&self, event: LanEvent) {
        let _ = self.app.emit(EVENT_CHANNEL, event);
    }

    fn my_beacon(&self) -> DiscoveryBeacon {
        DiscoveryBeacon {
            magic: "ZEPHRIX_LAN_V1".to_string(),
            id: self.device_id.clone(),
            name: self.device_name.lock().unwrap().clone(),
            os: current_os().to_string(),
            port: LAN_PORT,
        }
    }

    fn snapshot_devices(&self) -> Vec<LanDevice> {
        let cutoff = now_ms().saturating_sub(90_000);
        let mut map = self.devices.lock().unwrap();
        map.retain(|_, d| d.last_seen_at >= cutoff);
        let mut list: Vec<LanDevice> = map.values().cloned().collect();
        list.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        list
    }

    fn upsert_peer(&self, beacon: DiscoveryBeacon, ip: String, latency_ms: u64) {
        if beacon.id == self.device_id || beacon.magic != "ZEPHRIX_LAN_V1" {
            return;
        }
        let auto_accept = self.auto_accept_ids.lock().unwrap().contains(&beacon.id);
        let changed = {
            let mut map = self.devices.lock().unwrap();
            let prev = map.get(&beacon.id).cloned();
            let dev = LanDevice {
                id: beacon.id.clone(),
                name: beacon.name,
                os: beacon.os,
                ip,
                port: beacon.port,
                signal_strength: 4,
                latency_ms: latency_ms.max(1),
                auto_accept,
                online: true,
                last_seen_at: now_ms(),
            };
            let is_new_or_changed = prev
                .map(|p| p.ip != dev.ip || p.name != dev.name || !p.online)
                .unwrap_or(true);
            map.insert(beacon.id, dev);
            is_new_or_changed
        };
        if changed {
            self.emit_event(LanEvent::DevicesUpdated {
                devices: self.snapshot_devices(),
            });
        }
    }

    fn register_cancel_flag(&self, transfer_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        self.cancellations
            .lock()
            .unwrap()
            .insert(transfer_id.to_string(), flag.clone());
        flag
    }

    fn clear_cancel_flag(&self, transfer_id: &str) {
        self.cancellations.lock().unwrap().remove(transfer_id);
    }
}

// ---------- Axum HTTP Server Handlers ----------

async fn handle_web_ui(AxumState(state): AxumState<Arc<LanState>>) -> Html<String> {
    let name = state.device_name.lock().unwrap().clone();
    Html(format!(
        r#"<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Zephrix Web Share · {name}</title>
<style>
body{{background:#080B10;color:#f4f4f5;font-family:system-ui,sans-serif;margin:0;padding:24px;display:flex;justify-content:center}}
.card{{max-width:440px;width:100%;background:rgba(24,24,27,.8);border:1px solid rgba(255,255,255,.12);border-radius:20px;padding:24px}}
h1{{margin:0 0 6px;font-size:22px;background:linear-gradient(90deg,#00E5FF,#D946EF);-webkit-background-clip:text;color:transparent}}
p{{color:#a1a1aa;font-size:14px;margin:0 0 18px}}
input[type=file]{{width:100%;padding:14px;background:#11151d;border:1px dashed #00E5FF;border-radius:12px;color:#e4e4e7;box-sizing:border-box}}
button{{margin-top:14px;width:100%;padding:13px;border:0;border-radius:12px;font-weight:700;font-size:15px;cursor:pointer;color:#05070b;background:linear-gradient(90deg,#00E5FF,#D946EF)}}
#status{{margin-top:14px;font-size:13px;color:#34d399;word-break:break-word}}
</style></head><body><div class="card">
<h1>Zephrix LAN Drop</h1>
<p>Send files directly to <b>{name}</b> over local Wi-Fi (0 MB internet used).</p>
<input id="f" type="file" multiple>
<button onclick="send()">Send Files Now</button>
<div id="status"></div>
<script>
async function send(){{
  const files = document.getElementById('f').files;
  const st = document.getElementById('status');
  if(!files.length){{st.textContent='Select at least one file.';return;}}
  for(const file of files){{
    st.textContent='Sending '+file.name+'...';
    const url='/api/upload?fileName='+encodeURIComponent(file.name)+'&totalBytes='+file.size+'&fileCount='+files.length+'&peerName=Web+Browser';
    const res=await fetch(url,{{method:'POST',body:file}});
    if(!res.ok){{st.textContent='Failed: '+file.name;return;}}
  }}
  st.textContent='Done! Saved to Zephrix Downloads.';
}}
</script></div></body></html>"#
    ))
}

async fn handle_ping(
    AxumState(state): AxumState<Arc<LanState>>,
    axum::extract::ConnectInfo(addr): axum::extract::ConnectInfo<SocketAddr>,
    body: axum::body::Bytes,
) -> Json<DiscoveryBeacon> {
    if let Ok(peer_beacon) = serde_json::from_slice::<DiscoveryBeacon>(&body) {
        state.upsert_peer(peer_beacon, addr.ip().to_string(), 1);
    }
    Json(state.my_beacon())
}

async fn handle_clipboard(
    AxumState(state): AxumState<Arc<LanState>>,
    Json(payload): Json<ClipboardPayload>,
) -> impl IntoResponse {
    let item = ClipboardItem {
        id: format!("clip-{}", Uuid::new_v4().simple()),
        text: payload.text,
        direction: "received".to_string(),
        peer_name: payload.peer_name,
        timestamp: now_ms(),
    };
    state.emit_event(LanEvent::ClipboardReceived { item });
    (StatusCode::OK, Json(serde_json::json!({ "ok": true })))
}

async fn handle_offer(
    AxumState(state): AxumState<Arc<LanState>>,
    Json(req): Json<OfferRequest>,
) -> impl IntoResponse {
    let require_manual = *state.require_manual_approval.lock().unwrap();
    let is_auto = state.auto_accept_ids.lock().unwrap().contains(&req.peer_id);

    if !require_manual || is_auto {
        return (
            StatusCode::OK,
            Json(serde_json::json!({ "accepted": true, "transferId": req.offer_id })),
        );
    }

    let (tx, rx) = oneshot::channel::<bool>();
    state
        .pending_offers
        .lock()
        .unwrap()
        .insert(req.offer_id.clone(), tx);

    state.emit_event(LanEvent::IncomingFileOffer {
        offer: IncomingFileOffer {
            id: req.offer_id.clone(),
            peer_id: req.peer_id,
            peer_name: req.peer_name,
            peer_os: req.peer_os,
            file_name: req.file_name,
            file_count: req.file_count,
            total_bytes: req.total_bytes,
            created_at: now_ms(),
        },
    });

    let accepted = tokio::time::timeout(Duration::from_secs(60), rx)
        .await
        .ok()
        .and_then(|r| r.ok())
        .unwrap_or(false);

    state.pending_offers.lock().unwrap().remove(&req.offer_id);

    (
        StatusCode::OK,
        Json(serde_json::json!({ "accepted": accepted, "transferId": req.offer_id })),
    )
}

async fn handle_upload(
    AxumState(state): AxumState<Arc<LanState>>,
    Query(q): Query<UploadQuery>,
    body: Body,
) -> impl IntoResponse {
    let transfer_id = q
        .transfer_id
        .unwrap_or_else(|| format!("xfer-{}", Uuid::new_v4().simple()));
    let safe_name = sanitize_filename(&q.file_name);
    let peer_id = q.peer_id.unwrap_or_else(|| "lan-peer".to_string());
    let peer_name = q.peer_name.unwrap_or_else(|| "LAN Device".to_string());
    let file_count = q.file_count.unwrap_or(1);
    let expected_total = q.total_bytes.unwrap_or(0);

    let dest_path = match resolve_save_path(&state.app, &safe_name) {
        Ok(p) => p,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
                .into_response();
        }
    };

    let mut out_file = match tokio::fs::File::create(&dest_path).await {
        Ok(f) => f,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };

    let cancel_flag = state.register_cancel_flag(&transfer_id);
    let started_at = now_ms();
    let start_instant = Instant::now();
    let mut last_emit = Instant::now() - Duration::from_millis(250);
    let mut received: u64 = 0;
    let mut speed_history: Vec<f64> = Vec::new();
    let mut hasher = Sha256::new();

    let mut stream = body.into_data_stream();
    while let Some(chunk_res) = stream.next().await {
        if cancel_flag.load(Ordering::Relaxed) {
            drop(out_file);
            let _ = tokio::fs::remove_file(&dest_path).await;
            state.clear_cancel_flag(&transfer_id);
            state.emit_event(LanEvent::TransferCancelled {
                transfer_id: transfer_id.clone(),
            });
            return (
                StatusCode::REQUEST_TIMEOUT,
                Json(serde_json::json!({ "error": "Cancelled by receiver" })),
            )
                .into_response();
        }

        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(out_file);
                let _ = tokio::fs::remove_file(&dest_path).await;
                state.clear_cancel_flag(&transfer_id);
                return (
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({ "error": e.to_string() })),
                )
                    .into_response();
            }
        };

        hasher.update(&chunk);
        if let Err(e) = out_file.write_all(&chunk).await {
            drop(out_file);
            let _ = tokio::fs::remove_file(&dest_path).await;
            state.clear_cancel_flag(&transfer_id);
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response();
        }

        received += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(160) {
            last_emit = Instant::now();
            let elapsed = start_instant.elapsed().as_secs_f64().max(0.05);
            let speed_mbps = ((received as f64 / 1_048_576.0) / elapsed * 10.0).round() / 10.0;
            speed_history.push(speed_mbps);
            if speed_history.len() > 20 {
                speed_history.remove(0);
            }
            let total = expected_total.max(received).max(1);
            let pct = ((received as f64 / total as f64) * 100.0).min(99.0) as u8;
            let rem_bytes = total.saturating_sub(received) as f64;
            let eta = if speed_mbps > 0.05 {
                rem_bytes / (speed_mbps * 1_048_576.0)
            } else {
                0.0
            };

            state.emit_event(LanEvent::TransferProgress {
                session: TransferSession {
                    id: transfer_id.clone(),
                    direction: "received".to_string(),
                    peer_id: peer_id.clone(),
                    peer_name: peer_name.clone(),
                    file_name: safe_name.clone(),
                    file_count,
                    transferred_bytes: received,
                    total_bytes: total,
                    speed_mbps,
                    speed_history: speed_history.clone(),
                    progress_percent: pct,
                    eta_seconds: eta,
                    status: "transferring".to_string(),
                    started_at,
                    sha256: None,
                },
            });
        }
    }

    let _ = out_file.flush().await;
    state.clear_cancel_flag(&transfer_id);

    let sha256 = hex::encode(hasher.finalize());
    let elapsed = start_instant.elapsed().as_secs_f64().max(0.05);
    let avg_speed = ((received as f64 / 1_048_576.0) / elapsed * 10.0).round() / 10.0;
    if speed_history.is_empty() {
        speed_history.push(avg_speed);
    }

    let session = TransferSession {
        id: transfer_id.clone(),
        direction: "received".to_string(),
        peer_id,
        peer_name: peer_name.clone(),
        file_name: safe_name.clone(),
        file_count,
        transferred_bytes: received,
        total_bytes: received.max(expected_total),
        speed_mbps: avg_speed,
        speed_history,
        progress_percent: 100,
        eta_seconds: 0.0,
        status: "completed".to_string(),
        started_at,
        sha256: Some(sha256.clone()),
    };

    let record = HistoryRecord {
        id: format!("hist-{}", Uuid::new_v4().simple()),
        file_name: safe_name,
        file_count,
        size_bytes: received,
        direction: "received".to_string(),
        peer_name,
        timestamp: now_ms(),
        sha256: sha256.clone(),
        verified: true,
        avg_speed_mbps: avg_speed,
    };

    state.emit_event(LanEvent::TransferCompleted { session, record });

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "ok": true,
            "sha256": sha256,
            "savedPath": dest_path.to_string_lossy()
        })),
    )
        .into_response()
}

// ---------- UDP Discovery + Subnet Fallback ----------

fn build_udp_socket() -> Option<tokio::net::UdpSocket> {
    let sock = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)).ok()?;
    let _ = sock.set_reuse_address(true);
    let _ = sock.set_broadcast(true);
    let _ = sock.set_nonblocking(true);
    sock.bind(&SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, LAN_PORT).into())
        .ok()?;
    let _ = sock.join_multicast_v4(&MULTICAST_ADDR, &Ipv4Addr::UNSPECIFIED);
    let std_sock: StdUdpSocket = sock.into();
    tokio::net::UdpSocket::from_std(std_sock).ok()
}

async fn broadcast_beacon(state: &Arc<LanState>) {
    if let Ok(payload) = serde_json::to_vec(&state.my_beacon()) {
        if let Ok(sock) = tokio::net::UdpSocket::bind("0.0.0.0:0").await {
            let _ = sock.set_broadcast(true);
            let _ = sock
                .send_to(&payload, SocketAddrV4::new(MULTICAST_ADDR, LAN_PORT))
                .await;
            let _ = sock
                .send_to(
                    &payload,
                    SocketAddrV4::new(Ipv4Addr::BROADCAST, LAN_PORT),
                )
                .await;
        }
    }
}

async fn probe_local_subnet(state: Arc<LanState>) {
    let local_ip = detect_local_ipv4();
    if local_ip.is_loopback() {
        return;
    }
    let octets = local_ip.octets();
    let beacon = state.my_beacon();
    let sem = Arc::new(tokio::sync::Semaphore::new(64));
    let mut handles = Vec::with_capacity(254);

    for last in 1u8..=254u8 {
        if last == octets[3] {
            continue;
        }
        let target_ip = Ipv4Addr::new(octets[0], octets[1], octets[2], last);
        let permit_sem = sem.clone();
        let st = state.clone();
        let my_b = beacon.clone();
        handles.push(tokio::spawn(async move {
            let _permit = match permit_sem.acquire_owned().await {
                Ok(p) => p,
                Err(_) => return,
            };
            let url = format!("http://{}:{}/api/ping", target_ip, LAN_PORT);
            let t0 = Instant::now();
            let res = st
                .http_client
                .post(&url)
                .timeout(Duration::from_millis(320))
                .json(&my_b)
                .send()
                .await;
            if let Ok(resp) = res {
                if let Ok(peer) = resp.json::<DiscoveryBeacon>().await {
                    let ms = t0.elapsed().as_millis() as u64;
                    st.upsert_peer(peer, target_ip.to_string(), ms);
                }
            }
        }));
    }

    for h in handles {
        let _ = h.await;
    }
}

// ---------- Tauri Commands ----------

#[tauri::command]
fn get_lan_runtime_info(state: State<'_, Arc<LanState>>) -> RuntimeInfoResponse {
    RuntimeInfoResponse {
        local_ip: detect_local_ipv4().to_string(),
        port: LAN_PORT,
        device_id: state.device_id.clone(),
        device_name: state.device_name.lock().unwrap().clone(),
        pairing_pin: state.pairing_pin.clone(),
    }
}

#[tauri::command]
async fn update_lan_settings(
    state: State<'_, Arc<LanState>>,
    device_name: String,
    require_manual_approval: bool,
) -> Result<(), String> {
    if !device_name.trim().is_empty() {
        *state.device_name.lock().unwrap() = device_name.trim().to_string();
    }
    *state.require_manual_approval.lock().unwrap() = require_manual_approval;
    broadcast_beacon(&state).await;
    Ok(())
}

#[tauri::command]
async fn scan_lan_devices(state: State<'_, Arc<LanState>>) -> Result<Vec<LanDevice>, String> {
    state.emit_event(LanEvent::ScanStarted);
    broadcast_beacon(&state).await;
    probe_local_subnet(state.inner().clone()).await;
    let devices = state.snapshot_devices();
    state.emit_event(LanEvent::ScanFinished {
        devices: devices.clone(),
    });
    Ok(devices)
}

#[tauri::command]
fn set_device_auto_accept(
    state: State<'_, Arc<LanState>>,
    device_id: String,
    enabled: bool,
) -> Option<LanDevice> {
    {
        let mut set = state.auto_accept_ids.lock().unwrap();
        if enabled {
            set.insert(device_id.clone());
        } else {
            set.remove(&device_id);
        }
    }
    let updated = {
        let mut map = state.devices.lock().unwrap();
        if let Some(dev) = map.get_mut(&device_id) {
            dev.auto_accept = enabled;
            Some(dev.clone())
        } else {
            None
        }
    };
    if updated.is_some() {
        state.emit_event(LanEvent::DevicesUpdated {
            devices: state.snapshot_devices(),
        });
    }
    updated
}

#[tauri::command]
fn respond_to_incoming_offer(
    state: State<'_, Arc<LanState>>,
    offer_id: String,
    accept: bool,
) -> Result<(), String> {
    if let Some(tx) = state.pending_offers.lock().unwrap().remove(&offer_id) {
        let _ = tx.send(accept);
    }
    Ok(())
}

#[tauri::command]
fn cancel_lan_transfer(state: State<'_, Arc<LanState>>, transfer_id: String) -> Result<(), String> {
    if let Some(flag) = state.cancellations.lock().unwrap().get(&transfer_id) {
        flag.store(true, Ordering::Relaxed);
    }
    state.emit_event(LanEvent::TransferCancelled { transfer_id });
    Ok(())
}

#[tauri::command]
async fn send_lan_clipboard(
    state: State<'_, Arc<LanState>>,
    target_device_id: String,
    text: String,
) -> Result<ClipboardItem, String> {
    let target = state
        .devices
        .lock()
        .unwrap()
        .get(&target_device_id)
        .cloned()
        .ok_or_else(|| "Selected LAN peer is offline or not found.".to_string())?;

    let my_name = state.device_name.lock().unwrap().clone();
    let url = format!("http://{}:{}/api/clipboard", target.ip, target.port);
    state
        .http_client
        .post(&url)
        .timeout(Duration::from_secs(8))
        .json(&serde_json::json!({
            "peerName": my_name,
            "text": text
        }))
        .send()
        .await
        .map_err(|e| format!("Failed to reach {}: {}", target.name, e))?;

    let item = ClipboardItem {
        id: format!("clip-{}", Uuid::new_v4().simple()),
        text,
        direction: "sent".to_string(),
        peer_name: target.name,
        timestamp: now_ms(),
    };
    state.emit_event(LanEvent::ClipboardSent { item: item.clone() });
    Ok(item)
}

#[tauri::command]
async fn request_transfer_offer(
    state: State<'_, Arc<LanState>>,
    target_device_id: String,
    file_name: String,
    file_count: usize,
    total_bytes: u64,
) -> Result<OfferDecisionResponse, String> {
    let target = state
        .devices
        .lock()
        .unwrap()
        .get(&target_device_id)
        .cloned()
        .ok_or_else(|| "Selected LAN peer is offline. Click Rescan LAN first.".to_string())?;

    let offer_id = format!("xfer-{}", Uuid::new_v4().simple());
    let my_name = state.device_name.lock().unwrap().clone();
    let offer_url = format!("http://{}:{}/api/offer", target.ip, target.port);

    let resp = state
        .http_client
        .post(&offer_url)
        .timeout(Duration::from_secs(65))
        .json(&OfferRequest {
            offer_id: offer_id.clone(),
            peer_id: state.device_id.clone(),
            peer_name: my_name,
            peer_os: current_os().to_string(),
            file_name,
            file_count,
            total_bytes,
        })
        .send()
        .await
        .map_err(|e| format!("Could not reach {}: {}", target.name, e))?;

    let body: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let accepted = body
        .get("accepted")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    Ok(OfferDecisionResponse {
        accepted,
        transfer_id: offer_id,
        target_url: format!("http://{}:{}", target.ip, target.port),
        peer_id: target.id,
        peer_name: target.name,
    })
}

#[tauri::command]
async fn send_native_files(
    state: State<'_, Arc<LanState>>,
    target_device_id: String,
    paths: Vec<String>,
) -> Result<TransferSession, String> {
    let target = state
        .devices
        .lock()
        .unwrap()
        .get(&target_device_id)
        .cloned()
        .ok_or_else(|| "Selected LAN peer is offline. Click Rescan LAN first.".to_string())?;

    let files = collect_native_files(&paths);
    if files.is_empty() {
        return Err("No readable files found in dropped paths.".to_string());
    }

    let mut total_bytes: u64 = 0;
    for p in &files {
        if let Ok(meta) = std::fs::metadata(p) {
            total_bytes += meta.len();
        }
    }

    let first_name = files[0]
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file.bin")
        .to_string();
    let display_label = if files.len() == 1 {
        first_name.clone()
    } else {
        format!("{} (+{} more)", first_name, files.len() - 1)
    };

    let transfer_id = format!("xfer-{}", Uuid::new_v4().simple());
    let my_name = state.device_name.lock().unwrap().clone();
    let offer_url = format!("http://{}:{}/api/offer", target.ip, target.port);

    let offer_resp = state
        .http_client
        .post(&offer_url)
        .timeout(Duration::from_secs(65))
        .json(&OfferRequest {
            offer_id: transfer_id.clone(),
            peer_id: state.device_id.clone(),
            peer_name: my_name.clone(),
            peer_os: current_os().to_string(),
            file_name: display_label.clone(),
            file_count: files.len(),
            total_bytes,
        })
        .send()
        .await
        .map_err(|e| format!("Could not reach {}: {}", target.name, e))?;

    let offer_json: serde_json::Value = offer_resp.json().await.map_err(|e| e.to_string())?;
    if !offer_json
        .get("accepted")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        return Err(format!("{} declined the incoming transfer.", target.name));
    }

    let started_at = now_ms();
    let initial_session = TransferSession {
        id: transfer_id.clone(),
        direction: "sent".to_string(),
        peer_id: target.id.clone(),
        peer_name: target.name.clone(),
        file_name: display_label.clone(),
        file_count: files.len(),
        transferred_bytes: 0,
        total_bytes: total_bytes.max(1),
        speed_mbps: 0.0,
        speed_history: vec![0.0],
        progress_percent: 0,
        eta_seconds: 0.0,
        status: "transferring".to_string(),
        started_at,
        sha256: None,
    };

    state.emit_event(LanEvent::TransferProgress {
        session: initial_session.clone(),
    });

    let st = state.inner().clone();
    let cancel_flag = st.register_cancel_flag(&transfer_id);
    let tid = transfer_id.clone();

    tauri::async_runtime::spawn(async move {
        let start_instant = Instant::now();
        let sent_counter = Arc::new(AtomicU64::new(0));
        let last_emit = Arc::new(Mutex::new(Instant::now() - Duration::from_millis(250)));
        let speed_hist = Arc::new(Mutex::new(Vec::<f64>::new()));
        let mut last_sha = String::new();

        for path in &files {
            if cancel_flag.load(Ordering::Relaxed) {
                st.clear_cancel_flag(&tid);
                st.emit_event(LanEvent::TransferCancelled {
                    transfer_id: tid.clone(),
                });
                return;
            }

            let fname = path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("file.bin")
                .to_string();
            let fsize = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);

            let file = match tokio::fs::File::open(path).await {
                Ok(f) => f,
                Err(_) => continue,
            };

            let sc = sent_counter.clone();
            let cf = cancel_flag.clone();
            let le = last_emit.clone();
            let sh = speed_hist.clone();
            let st_emit = st.clone();
            let tid_c = tid.clone();
            let peer_id_c = target.id.clone();
            let peer_name_c = target.name.clone();
            let label_c = display_label.clone();
            let file_count = files.len();

            let stream = ReaderStream::with_capacity(file, 64 * 1024).map(move |chunk_res| {
                if cf.load(Ordering::Relaxed) {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::Interrupted,
                        "cancelled",
                    ));
                }
                if let Ok(ref chunk) = chunk_res {
                    let sent = sc.fetch_add(chunk.len() as u64, Ordering::Relaxed)
                        + chunk.len() as u64;
                    let mut guard = le.lock().unwrap();
                    if guard.elapsed() >= Duration::from_millis(160) {
                        *guard = Instant::now();
                        drop(guard);
                        let elapsed = start_instant.elapsed().as_secs_f64().max(0.05);
                        let speed =
                            ((sent as f64 / 1_048_576.0) / elapsed * 10.0).round() / 10.0;
                        let mut hist = sh.lock().unwrap();
                        hist.push(speed);
                        if hist.len() > 20 {
                            hist.remove(0);
                        }
                        let hist_snap = hist.clone();
                        drop(hist);
                        let denom = total_bytes.max(1);
                        let pct = ((sent as f64 / denom as f64) * 100.0).min(99.0) as u8;
                        let rem = denom.saturating_sub(sent) as f64;
                        let eta = if speed > 0.05 {
                            rem / (speed * 1_048_576.0)
                        } else {
                            0.0
                        };
                        st_emit.emit_event(LanEvent::TransferProgress {
                            session: TransferSession {
                                id: tid_c.clone(),
                                direction: "sent".to_string(),
                                peer_id: peer_id_c.clone(),
                                peer_name: peer_name_c.clone(),
                                file_name: label_c.clone(),
                                file_count,
                                transferred_bytes: sent,
                                total_bytes: denom,
                                speed_mbps: speed,
                                speed_history: hist_snap,
                                progress_percent: pct,
                                eta_seconds: eta,
                                status: "transferring".to_string(),
                                started_at,
                                sha256: None,
                            },
                        });
                    }
                }
                chunk_res
            });

            let upload_url = format!(
                "http://{}:{}/api/upload?transferId={}&fileName={}&fileCount={}&totalBytes={}&peerId={}&peerName={}",
                target.ip,
                target.port,
                urlencoding::encode(&tid),
                urlencoding::encode(&fname),
                files.len(),
                fsize,
                urlencoding::encode(&st.device_id),
                urlencoding::encode(&my_name),
            );

            match st
                .http_client
                .post(&upload_url)
                .body(reqwest::Body::wrap_stream(stream))
                .send()
                .await
            {
                Ok(resp) => {
                    if let Ok(v) = resp.json::<serde_json::Value>().await {
                        if let Some(h) = v.get("sha256").and_then(|x| x.as_str()) {
                            last_sha = h.to_string();
                        }
                    }
                }
                Err(_) => {
                    st.clear_cancel_flag(&tid);
                    st.emit_event(LanEvent::TransferCancelled {
                        transfer_id: tid.clone(),
                    });
                    return;
                }
            }
        }

        st.clear_cancel_flag(&tid);
        let final_sent = sent_counter.load(Ordering::Relaxed);
        let elapsed = start_instant.elapsed().as_secs_f64().max(0.05);
        let avg_speed = ((final_sent as f64 / 1_048_576.0) / elapsed * 10.0).round() / 10.0;
        let mut hist = speed_hist.lock().unwrap().clone();
        if hist.is_empty() {
            hist.push(avg_speed);
        }

        let done_session = TransferSession {
            id: tid.clone(),
            direction: "sent".to_string(),
            peer_id: target.id,
            peer_name: target.name.clone(),
            file_name: display_label.clone(),
            file_count: files.len(),
            transferred_bytes: final_sent,
            total_bytes: total_bytes.max(final_sent),
            speed_mbps: avg_speed,
            speed_history: hist,
            progress_percent: 100,
            eta_seconds: 0.0,
            status: "completed".to_string(),
            started_at,
            sha256: Some(last_sha.clone()),
        };

        let record = HistoryRecord {
            id: format!("hist-{}", Uuid::new_v4().simple()),
            file_name: display_label,
            file_count: files.len(),
            size_bytes: final_sent,
            direction: "sent".to_string(),
            peer_name: target.name,
            timestamp: now_ms(),
            sha256: last_sha,
            verified: true,
            avg_speed_mbps: avg_speed,
        };

        st.emit_event(LanEvent::TransferCompleted {
            session: done_session,
            record,
        });
    });

    Ok(initial_session)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            let pin_num = (now_ms() % 900_000) + 100_000;
            let pin_str = format!("{}-{}", pin_num / 1000, pin_num % 1000);
            let lan_state = Arc::new(LanState {
                app: app.handle().clone(),
                device_id: format!("zph-{}", Uuid::new_v4().simple()),
                pairing_pin: pin_str,
                device_name: Mutex::new(default_device_name()),
                require_manual_approval: Mutex::new(true),
                devices: Mutex::new(HashMap::new()),
                auto_accept_ids: Mutex::new(HashSet::new()),
                pending_offers: Mutex::new(HashMap::new()),
                cancellations: Mutex::new(HashMap::new()),
                http_client: reqwest::Client::builder()
                    .no_proxy()
                    .build()
                    .unwrap_or_else(|_| reqwest::Client::new()),
            });

            app.manage(lan_state.clone());

            // 1. Local HTTP Server on port 53317
            let http_state = lan_state.clone();
            tauri::async_runtime::spawn(async move {
                let router = Router::new()
                    .route("/", get(handle_web_ui))
                    .route("/api/ping", post(handle_ping).get(handle_ping))
                    .route("/api/clipboard", post(handle_clipboard))
                    .route("/api/offer", post(handle_offer))
                    .route("/api/upload", post(handle_upload))
                    .layer(DefaultBodyLimit::disable())
                    .layer(CorsLayer::permissive())
                    .with_state(http_state);

                if let Ok(listener) =
                    tokio::net::TcpListener::bind(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, LAN_PORT))
                        .await
                {
                    let _ = axum::serve(
                        listener,
                        router.into_make_service_with_connect_info::<SocketAddr>(),
                    )
                    .await;
                }
            });

            // 2. UDP Multicast + Broadcast Listener
            let udp_rx_state = lan_state.clone();
            tauri::async_runtime::spawn(async move {
                if let Some(socket) = build_udp_socket() {
                    let mut buf = [0u8; 2048];
                    loop {
                        if let Ok((len, addr)) = socket.recv_from(&mut buf).await {
                            if let Ok(beacon) = serde_json::from_slice::<DiscoveryBeacon>(&buf[..len])
                            {
                                udp_rx_state.upsert_peer(beacon, addr.ip().to_string(), 1);
                            }
                        }
                    }
                }
            });

            // 3. Periodic UDP Beacon Broadcaster (every 4s)
            let udp_tx_state = lan_state.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    broadcast_beacon(&udp_tx_state).await;
                    tokio::time::sleep(Duration::from_secs(4)).await;
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_lan_runtime_info,
            update_lan_settings,
            scan_lan_devices,
            set_device_auto_accept,
            respond_to_incoming_offer,
            cancel_lan_transfer,
            send_lan_clipboard,
            request_transfer_offer,
            send_native_files,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Zephrix");
}