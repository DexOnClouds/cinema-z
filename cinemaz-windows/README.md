# CinemaZ

A fast, lightweight **Watch-Together Cinema & Video Player** for **Windows** and **Android**, built with **Rust** and **`iroh`** P2P networking.

Watch downloaded movies together in **full original local quality** (4K, 10-bit HEVC, `.mkv`, `.mp4`, dual audio, styled subtitles)—with **no media streaming**, **no media servers**, and **no database**.

---

## Platforms

| Platform | Status | Media Engine |
| :--- | :--- | :--- |
| **Windows** | Available | `libmpv` (`tauri-plugin-libmpv`) + Tauri v2 + React |
| **Android** | Available | `Media3` / ExoPlayer + Jetpack Compose + Rust (`UniFFI`) |
| **macOS** | Coming Soon | — |

---

## Features

- **Simple Room Creation & Discovery** — Tap **Create** and set a **4-digit password** to open `<YourName>'s room`. Friends tap **Join** to browse active rooms (newest first), select your room, and enter the 4-digit PIN—works across **PC ↔ Android** over internet or LAN.
- **Immersive Theater Lobby ("Please get ready")** — Creating or joining takes you straight to the mini theater screen with live **Ready / Not Ready** status for both viewers. Once both files match, a synced **3 → 2 → 1** countdown dims the house lights and starts playback.
- **Automatic Host Migration & Session Resume** — If the host disconnects, room ownership automatically shifts to the remaining friend under the same room name and PIN. Reopening the app offers **"Do you want to start the same room?"**, auto-loading your movie and reconnecting with a `"<Name> has rejoined"` toast.
- **Fast Disconnect Detection & Auto-Pause** — Sub-second ping/keepalive (`400ms` heartbeat, `1.5s` timeout) pauses playback immediately if a peer drops or closes the app.
- **Universal Local Playback** — Plays `.mp4`, `.mkv`, `.avi`, `.mov`, `.webm`, H.264/HEVC/AV1, multiple audio tracks, and embedded or external `.srt` / `.ass` subtitles.
- **Smart File Verification (`BLAKE3`)** — Verifies file fingerprint and runtime length before playback (ignores differing filenames while blocking mismatched videos).
- **Styled Subtitles & Screen Crop** — Switch between **Normal**, **Netflix** (crisp monospace with dark translucent box), and **Yellow** subtitle styles, adjust vertical position, and crop (`Fit`, `Fill`, or `21:9 Cinema`).
- **Ephemeral Live Chat & Typing Bubble** — Encrypted P2P chat with quick reactions (`🍿 😂 😱 ❤️ 🔥`), a right-side stack of the 3 most recent whisper messages, and a live **`<Name> is typing •••`** liquid-glass indicator—never saved to disk.

---

## Download & Install

### Windows
1. Download the latest **`CinemaZ_x.x.x_x64-setup.exe`** from the [Releases](../../releases) page.
2. Run the installer.
   - *SmartScreen note:* Because the installer is unsigned, click **More info → Run anyway** if prompted.
   - Click **Allow access** on the Windows Firewall prompt when hosting or joining.

### Android
1. Download the latest **`CinemaZ-android.apk`** from the [Releases](../../releases) page and install it on your phone.
2. Grant storage/file access when selecting your local movie file.

---

## How to Watch Together

1. **User 1 (Create):** On the home screen, tap **Create**, enter a **4-digit password**, and tap **Create**.
2. **User 2 (Join):** On the home screen, tap **Join**, pick your friend's room (e.g. `Dex's room` at the top of active rooms), and enter the **4-digit password**.
3. **Get Ready:** Each viewer selects their local movie file on the mini theater screen.
4. **Watch:** Once both show **Ready** and files match, the **3 → 2 → 1** countdown runs and playback begins in sync!

---

## Keyboard Shortcuts (Windows)

| Key | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `←` / `→` | Seek ±5 seconds |
| `F` / `Double-click` | Toggle Fullscreen |
| `Esc` | Exit Fullscreen / Unmaximize Window |
| `C` | Toggle Live Chat |
| `Ctrl + O` | Open Movie File |

---

## Tech Stack

- **Core P2P & Sync (Shared):** Rust, `iroh` (P2P QUIC), `iroh-tickets`, `tokio`, `blake3`, MQTT + LAN UDP discovery
- **Windows App:** Tauri v2, `libmpv`, React, TypeScript, Vite, Phosphor Icons
- **Android App:** Kotlin, Jetpack Compose (Material 3), `Media3` ExoPlayer, `UniFFI`

---

## Building From Source

### Windows
**Prerequisites:** [Node.js](https://nodejs.org/) (LTS) & [Rust](https://rustup.rs/) (`stable-x86_64-pc-windows-msvc`)

```powershell
# 1. Install frontend dependencies
npm install

# 2. Download prebuilt Windows libmpv DLLs
npx tauri-plugin-libmpv-api setup-lib

# 3. Run in development mode
npm run tauri dev

# 4. Build Windows installer (.exe)
npm run tauri build
```

Installer output: `src-tauri/target/release/bundle/nsis/CinemaZ_0.1.0_x64-setup.exe`

### Android (`cinemaz-android`)
**Prerequisites:** Android SDK + NDK, `cargo-ndk`, and Rust `aarch64-linux-android` target

```powershell
# 1. Build Rust core for arm64-v8a
cd rust-core
cargo ndk -t arm64-v8a -o ../android-app/app/src/main/jniLibs build --release

# 2. (If Rust FFI exports changed) Regenerate Kotlin UniFFI bindings
cargo build --lib
target\debug\uniffi-bindgen.exe generate --library target\debug\cinemaz_core.dll --language kotlin --out-dir ../android-app/app/src/main/java

# 3. Build Android APK
cd ..\android-app
.\gradlew.bat assembleDebug
```
