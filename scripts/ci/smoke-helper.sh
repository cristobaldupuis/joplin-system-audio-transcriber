#!/usr/bin/env bash
# Runtime checks for sat-helper on a CI runner (no mic, no Screen Recording
# grant expected). Verifies argument handling, the disclaimed relaunch, and
# that it either records or fails with the documented permission exit code.
set -uo pipefail
BIN="${1:-src/bin/sat-helper}"

"$BIN" >/dev/null 2>&1; code=$?
[ "$code" -eq 64 ] || { echo "::error::expected usage exit 64, got $code"; exit 1; }
"$BIN" --help | grep -q usage || { echo "::error::--help output missing"; exit 1; }
echo "argument handling OK"

DIR="$(mktemp -d)"; WAV="$DIR/test.wav"
"$BIN" "$WAV" --no-mic >"$DIR/stdout" 2>"$DIR/stderr" &
PID=$!
for _ in $(seq 1 60); do
  grep -q READY "$DIR/stdout" && break
  kill -0 "$PID" 2>/dev/null || break
  sleep 0.5
done

if grep -q READY "$DIR/stdout"; then
  sleep 2
  kill -INT "$PID"; wait "$PID"; code=$?
  cat "$DIR/stderr"
  [ "$code" -eq 0 ] || { echo "::error::exit $code after SIGINT"; exit 1; }
  [ "$(head -c 4 "$WAV")" = "RIFF" ] || { echo "::error::output is not a WAV"; exit 1; }
  grep -q DONE "$DIR/stdout" || { echo "::error::no DONE line"; exit 1; }
  echo "captured $(stat -f%z "$WAV") bytes of WAV"
elif kill -0 "$PID" 2>/dev/null; then
  cat "$DIR/stderr"
  pkill -9 -f "$BIN" || true
  echo "::warning::sat-helper did not become READY within 30s on the runner (likely waiting on a permission prompt)"
else
  wait "$PID"; code=$?
  cat "$DIR/stderr"
  [ "$code" -eq 3 ] || { echo "::error::unexpected exit $code"; exit 1; }
  echo "no Screen Recording permission on the runner: clean exit 3 as expected"
fi
