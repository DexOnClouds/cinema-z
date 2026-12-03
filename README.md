# CinemaZ

A fast, lightweight local **Watch-Together Cinema & Video Player** built with **Rust**, **Tauri v2**, **libmpv**, and **iroh** P2P networking.

Watch downloaded movies together in **full original local quality** (4K, 10-bit HEVC, `.mkv`, `.mp4`, dual audio, styled subtitles)—with **no media streaming**, **no central server**, and **no database**.

---

## Features

- **Universal Local Playback (`libmpv`)** — Plays `.mp4`, `.mkv`, `.avi`, `.mov`, `.webm`, H.264/HEVC/AV1, dual-audio tracks, and embedded or external `.srt` / `.ass` subtitles.
- **Immersive Theater Lobby** — Starts movies paused inside a dark virtual theater room matching your movie's exact aspect ratio. House lights dim automatically during playback and expand smoothly into full cinema view.
- **Zero-Server P2P Sync (`iroh`)** — Host a private room and share an invite code. Play, pause, and seek stay synced with RTT ping compensation and smooth speed-nudging drift recovery.
- **Smart File Verification (`BLAKE3`)** — Verifies movie content and runtime length before playing (ignores differing filenames while blocking mismatched videos).
- **Disconnect Auto-Pause** — Automatically pauses playback and alerts you if your friend disconnects or drops offline.
- **Clean Subtitle Controls** — Switch between **Normal**, **Netflix**, and **Yellow** minimal subtitle styles and adjust vertical position up/down.
- **VLC-Style Screen Crop** — Fill your screen cleanly (`Fit`, `Fill Screen Crop`, or `21:9 Bar Crop`) without stretching.
- **Ephemeral Live Chat** — Chat and send quick reactions (`🍿 😂 😱 ❤️ 🔥`) over the encrypted P2P stream with floating whisper bubbles—never saved to disk or any database.

---

## Download & Install (Windows)

1. Download the latest **`CinemaZ_x.x.x_x64-setup.exe`** from the [Releases](../../releases) page.
2. Run the installer.
   - *First launch note:* Because the installer is unsigned, Windows SmartScreen may show *"Windows protected your PC"*. Click **More info → Run anyway**.
   - When hosting or joining a room for the first time, click **Allow access** on the Windows Firewall prompt.

---

## How to Watch Together

1. **User 1 (Host):** Open **CinemaZ** → click the glass folder to select your movie → click **Add Friend** (Seat 2) → **Create Invite Code** → **Copy**.
2. **User 2 (Friend):** Open **CinemaZ** → click **Join a Friend's Room** → paste the invite code → select the same movie file on your PC.
3. Once both seats show ready and files are verified, press **Play** (or **Expand Screen**) and enjoy!

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `←` / `→` | Seek ±5 seconds |
| `F` / `Double-click` | Toggle Fullscreen |
| `C` | Toggle Live Chat |
| `Ctrl + O` | Open Movie File |

---

## Tech Stack

- **Backend:** Rust, Tauri v2, `iroh` (P2P QUIC), `tokio`, `blake3`
- **Media Engine:** `libmpv` (`tauri-plugin-libmpv`)
- **Frontend:** React, TypeScript, Vite, Phosphor Icons

---

## Building From Source (Windows)

### Prerequisites
- [Node.js](https://nodejs.org/) (LTS)
- [Rust](https://rustup.rs/) (`stable-x86_64-pc-windows-msvc`)

### Setup & Run
```powershell
# 1. Install frontend dependencies
npm install

# 2. Download prebuilt Windows libmpv DLLs
npx tauri-plugin-libmpv-api setup-lib

# 3. Run in development mode
npm run tauri dev

# 4. Build final Windows setup .exe
npm run tauri build
```

The final installer will be generated at:
`src-tauri/target/release/bundle/nsis/CinemaZ_0.1.0_x64-setup.exe`
