#!/usr/bin/env bash
# End-to-end check of the bundled whisper-cli through the plugin's own
# transcribe() code (flags, progress parsing, output handling).
# Usage: smoke-whisper.sh <ggml model> <16 kHz wav> <expected phrase regex>
set -euo pipefail
MODEL="$1" WAV="$2" EXPECT="$3"
OUT="$(mktemp -d)"
npx tsc --outDir "$OUT" --module commonjs --target es2019 --skipLibCheck --esModuleInterop src/whisper.ts src/models.ts
cp "$WAV" "$OUT/sample.wav"

node - "$OUT" "$MODEL" "$EXPECT" <<'JS'
const [out, model, expect] = process.argv.slice(2);
const { transcribe } = require(`${out}/whisper`);
let progressSeen = false;
transcribe(`${out}/sample.wav`, {
  cliPath: 'src/bin/whisper-cli', modelPath: model, language: 'en',
  onProgress: () => { progressSeen = true; },
}).then(text => {
  console.log(`Transcript: ${text}`);
  console.log(`Progress reported: ${progressSeen}`);
  if (!new RegExp(expect, 'i').test(text)) { console.error('Transcript did not match'); process.exit(1); }
}).catch(err => { console.error(err); process.exit(1); });
JS
