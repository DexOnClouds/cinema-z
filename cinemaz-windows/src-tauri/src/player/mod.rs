use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

const CHUNK_SIZE: usize = 512 * 1024; // 512 KB head + 512 KB tail

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileFingerprint {
    pub file_name: String,
    pub file_size: u64,
    pub partial_hash: String,
    pub duration_secs: f64,
}

pub fn compute_file_fingerprint(
    file_path: &str,
    duration_secs: f64,
) -> Result<FileFingerprint, String> {
    let path = Path::new(file_path);
    let mut file = File::open(path).map_err(|e| format!("Cannot open file: {e}"))?;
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

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("video")
        .to_string();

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

/// Returns (is_match, message, filename_differs)
pub fn compare_files(
    local: &FileFingerprint,
    peer: &FileFingerprint,
) -> (bool, Option<String>, bool) {
    let name_differs = local.file_name != peer.file_name;

    // 1. Exact binary match (ignores filename completely)
    if local.partial_hash == peer.partial_hash && local.file_size == peer.file_size {
        let msg = if name_differs {
            Some("File name is different, but movie matches — ready!".to_string())
        } else {
            None
        };
        return (true, msg, name_differs);
    }

    // 2. Same runtime length (e.g. different rip/quality of same movie)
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