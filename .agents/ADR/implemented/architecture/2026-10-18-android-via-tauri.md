# ADR: Android app via Tauri 2 mobile, sharing one codebase with desktop

Status: implemented

## Problem

Litera was desktop-only (macOS, Windows, Linux). Reading on an Android phone required a separate app with its own library, highlights, and no reading assistant, leaving a reader's Library, Annotations, and Sessions stranded on desktop even with Sync enabled.

## Decision

Litera's Android app is built on Tauri 2's Android target (`arm64-v8a`, `minSdk 24`) in the same repository as desktop, functioning as a full standalone EPUB reader with opt-in Sync and KOReader Sync. Desktop and Android share `src/lib/`, `src/agent/`, `foliate-js`, UI primitives, and the Rust backend (`cfg`-gated where desktop-only).

Narrow Android viewports mount a dedicated mobile shell (page stack, touch/volume-key paging, assistant bottom sheet, immersive chrome) while tablets and wide screens keep the desktop shell. Missing WebView capabilities (Back gesture, volume keys, foreground/background lifecycle, `VIEW`/`SEND` intents, document picker, immersive mode, keep-screen-on, metered-network check) are exposed through one small Litera-owned Kotlin Tauri plugin behind a unified platform event bridge.

This decision builds on [S3-compatible sync](2026-09-11-s3-sync.md) and [KOReader progress sync](../feature/2026-10-17-koreader-progress-sync.md) unchanged — the phone is simply another device id.

## Alternatives considered

- **Native Kotlin Android app or a separate cross-platform stack** — Rejected because duplicating the Manifest merge semantics ([S3-compatible sync](2026-09-11-s3-sync.md)), Library store, KOReader Sync, and agent runtime in a second codebase would invite drift and cross-device data corruption.
- **Reusing the desktop resizable-panel layout on phones** — Rejected because multi-pane desktop chrome does not fit portrait phone screens; a separate mobile shell reuses domain logic and primitives without forcing desktop layout compromises.
- **Android Auto Backup (`allowBackup=true`)** — Explicitly disabled (`allowBackup=false`) so local LLM API keys and S3 credentials never leave the device to cloud backup.
- **Background scheduled Sync (`WorkManager`), push sync, folder watching, and `armeabi-v7a`/`x86_64` builds** — Rejected/out of scope in favour of foreground/background lifecycle sync hooks, a Wi-Fi-only toggle for large book-file transfers (while Manifest and Sessions sync on any network), and a single signed `arm64-v8a` APK per release.

## Consequences

- **Single source of domain truth**: Manifest merge semantics, Library persistence, KOReader Sync, and the agent runtime exist once across desktop and mobile.
- **Target-gated Rust backend**: Desktop-only features (`font-kit` system font enumeration, single-instance, window state, file associations, path-based "Open with") are gated with `cfg`. On Android, font listing keeps its command signature and returns fixed generic families (`serif`, `sans-serif`, `monospace`).
- **Path-less imports and duplicate detection**: Android imports arrive as bytes plus display name from the document picker or `VIEW`/`SEND` intents with no stable source path, so content-derived Book ids are the sole duplicate detector there; path-based `source_key` overwrite remains desktop-only.
- **WebView tradeoffs and native plugins**: Accepting a WebView-rendered reader means scrolling, swipe paging, text selection handles, and keyboard insets must be tuned in the mobile shell rather than coming natively. Capabilities missing from WebView (such as read-aloud TTS without `speechSynthesis`) require native Tauri plugins and remain deferred where unbuilt.
- **App-private storage**: Imported Books and credentials live in Android app-private storage (removed on uninstall), with `allowBackup=false` keeping credentials local.
- **CI and signing discipline**: Regular CI checks the Rust crate against `aarch64-linux-android` so `cfg`-gated changes cannot silently break Android; release signing depends on a single retained keystore (losing it breaks in-place APK upgrades).
