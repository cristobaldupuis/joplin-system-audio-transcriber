# System Audio Transcriber (Joplin plugin, macOS)

Record **system audio + your microphone** together, for example both sides of a video call. The recording is transcribed **locally** with [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and the transcript is inserted at the cursor in the current note.

> **Status: early (0.1).** macOS 13+ only. Audio never leaves your machine.

## Requirements

- macOS 13 Ventura or later (Apple Silicon or Intel)
- Joplin desktop 3.x

You don't need Homebrew or Terminal. The plugin ships with everything it runs:

- `sat-helper` captures the audio.
- `whisper-cli` from [whisper.cpp](https://github.com/ggml-org/whisper.cpp) transcribes it. On Apple Silicon it uses the GPU through Metal.

The Whisper model is downloaded automatically the first time you record.

## Install

1. Download `io.github.cristobaldupuis.system-audio-transcriber.jpl` from the [latest release](https://github.com/cristobaldupuis/joplin-system-audio-transcriber/releases/latest).
2. In Joplin, open **Joplin → Settings → Plugins**, click the gear icon, choose **Install from file**, and pick the `.jpl`. Restart Joplin.
3. Optional: in **Settings → System Audio Transcriber**, pick a **Whisper model** and a **Language**.
   - The default is *Base, multilingual* (142 MB) with automatic language detection.
   - *Large v3 Turbo* gives the best accuracy on Apple Silicon.

## Usage

1. Open a note and put the cursor where the transcript should go.
2. Choose **Tools → Start/Stop Recording**. A small panel shows the recording state and a timer, and has a Start/Stop button.
3. The first time you record with a model, the model downloads in the background while you record. The panel shows its progress.
4. Stop the recording. The audio is transcribed (the panel shows progress) and the text is inserted:
   - at the cursor, if the note you started in is still open;
   - appended to the end of that note, if you've switched to another note;
   - as a new note, if no note was open when you started.

If transcription fails, for example because the model download was interrupted, the recording is kept and the panel offers **Retry transcription**.

You can bind a shortcut to the command in **Settings → Keyboard Shortcuts**. To bring the panel back, use **Tools → Show/Hide Transcriber Panel**.

**Use headphones.** Without them, the microphone also picks up what your speakers play, so the other people on the call are recorded twice.

## ⚠️ macOS permissions (read this)

The helper needs two permissions. Both are granted to **`sat-helper`**, not to Joplin:

| Permission | Why | Where |
|---|---|---|
| **Screen & System Audio Recording** | ScreenCaptureKit (the macOS API for capturing system audio) is gated by this permission. **Nothing on your screen is recorded**: the helper asks for a 2×2-pixel video stream and throws the frames away. | System Settings → Privacy & Security → Screen & System Audio Recording |
| **Microphone** | Recording your voice. Not needed if you turn off "Also record the microphone". | System Settings → Privacy & Security → Microphone |

On first use, macOS asks for each permission. After you turn on Screen Recording for `sat-helper` in System Settings, start the recording again. If the panel says permission was denied, open the matching pane above and switch `sat-helper` on.

Two caveats:

- **Every plugin update asks again.** The helper is ad-hoc signed, not signed with a paid Apple Developer ID. macOS ties the permission grant to the exact binary, so each new version must be re-approved. If the toggle is on but recording still fails, remove `sat-helper` from the list with the "–" button and try again.
- Why `sat-helper` instead of Joplin? A process launched by Joplin normally inherits Joplin's privacy identity. Joplin's app bundle doesn't declare microphone usage, so the helper relaunches itself as its own "responsible process" (Chromium uses the same technique) with its own `Info.plist`.

## Troubleshooting

- **Dev console.** Open Help → Toggle Development Tools. The helper's stderr is included in any error the panel shows.
- **Model download fails.** You may be offline, or a firewall may block huggingface.co. You can download the model by hand from [huggingface.co/ggerganov/whisper.cpp](https://huggingface.co/ggerganov/whisper.cpp/tree/main) and point **Settings → Advanced → Custom model file** at it.
- **Use your own whisper.cpp build.** Set **Custom whisper-cli** in the advanced settings, e.g. `/opt/homebrew/bin/whisper-cli`.
- **Blocked by Gatekeeper.** The `.jpl` is extracted by Joplin, so this normally doesn't happen. If you downloaded `sat-helper` separately, run `xattr -d com.apple.quarantine /path/to/sat-helper`.
- **Run the helper by hand.** Run `/path/to/sat-helper /tmp/test.wav`, wait for `READY`, press Ctrl-C, then play `/tmp/test.wav`.

## How it works

```
Joplin plugin (TypeScript)                 sat-helper (Swift, /helper)
──────────────────────────                 ────────────────────────────
Start  → spawn sat-helper out.wav  ─────▶  ScreenCaptureKit  → system audio ┐
         wait for "READY" on stdout        AVAudioEngine     → microphone   ├→ 16 kHz mono tracks
Stop   → SIGINT                    ─────▶  mix tracks → out.wav → "DONE", exit 0
       → whisper-cli -m model -f out.wav -otxt   (bundled; model auto-downloaded)
       → insertText at cursor
```

- The helper converts each source to 16 kHz mono and streams it to its own temp file. The tracks are aligned on a shared clock, and gaps are filled with silence. On stop, the tracks are summed into one 16-bit PCM WAV, so memory stays flat for long meetings.
- The helper also stops and writes the WAV if its parent process dies.
- Exit codes: `3` = system audio failed or permission denied, `4` = microphone denied, `5` = write error, `6` = microphone device error, `64` = usage error.

## Development

```bash
npm install
```

```bash
npm run dist
```

`npm run dist` builds `publish/*.jpl`. It bundles `src/bin/sat-helper` if that file exists.

To build the native binaries, you need a Mac with Xcode or the Command Line Tools, plus cmake:

```bash
npm run build:helper
```

```bash
bash helper/build-whisper.sh
```

The first command produces `src/bin/sat-helper`. The second builds a pinned whisper.cpp release into `src/bin/whisper-cli`. Both are universal and ad-hoc signed. Without the bundled whisper-cli, the plugin falls back to a Homebrew install if it finds one. You can also point **Settings → Advanced → Custom capture helper** at any locally built `sat-helper`.

To load your build in Joplin, go to Settings → Plugins → Advanced → **Development plugins** and add this repository's folder.

### CI / releases

`.github/workflows/build.yml` runs on `macos-latest` for every push. It:

1. Builds both universal binaries.
2. Builds the `.jpl` with the binaries bundled.
3. Runs smoke tests:
   - `sat-helper` argument handling and its permission exit path;
   - every model download URL;
   - a real transcription of a sample through the plugin's own code with the bundled `whisper-cli`.
4. Uploads the files as workflow artifacts. Pushing a `v*` tag also creates a GitHub release with both files attached. The tag must match the version in `src/manifest.json` and `package.json`:

```bash
npm run updateVersion
```

```bash
git tag v0.1.1 && git push --tags
```

## Roadmap ideas

- On macOS 14.4+, use Core Audio process taps for audio-only capture under the narrower "System Audio Recording Only" permission. This would remove the Screen Recording requirement.
- Sign and notarize the helper with a Developer ID so permissions survive updates.
- Show live or partial transcription while recording.
- Separate "Me" and "Them" in the transcript, which is possible because the mic and system tracks are already recorded separately.
- Publish to npm so the plugin appears in Joplin's built-in plugin browser.

## License

MIT. See [LICENSE](LICENSE).

The `.jpl` bundles a `whisper-cli` binary built from [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT, © The ggml authors). Its license ships next to it as `bin/whisper.cpp-LICENSE.txt`. Whisper models are downloaded from the whisper.cpp project's Hugging Face repository and are MIT-licensed by OpenAI.
