#!/usr/bin/env bash
# Builds a self-contained, universal (arm64 + x86_64), ad-hoc signed
# whisper-cli from a pinned whisper.cpp release and copies it to
# src/bin/whisper-cli so `npm run dist` bundles it into the .jpl.
#
# - Static libs: the binary only depends on system frameworks.
# - arm64: Metal (shaders embedded) + Accelerate. x86_64: CPU + Accelerate.
# - Each arch is built separately (ggml picks CPU code by target arch), then lipo'd.
#
# Requires macOS with Xcode or the Command Line Tools, cmake and git.
set -euo pipefail

WHISPER_CPP_VERSION="${WHISPER_CPP_VERSION:-v1.9.6}"
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${WHISPER_BUILD_DIR:-$HERE/.build/whisper.cpp}"
OUT_DIR="$HERE/../src/bin"

if [ ! -d "$WORK/src/.git" ]; then
  rm -rf "$WORK/src"
  git clone --quiet --depth 1 --branch "$WHISPER_CPP_VERSION" https://github.com/ggml-org/whisper.cpp "$WORK/src"
fi

build_arch() {
  local arch="$1" metal="$2"
  cmake -S "$WORK/src" -B "$WORK/build-$arch" \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_OSX_ARCHITECTURES="$arch" \
    -DCMAKE_OSX_DEPLOYMENT_TARGET=13.0 \
    -DBUILD_SHARED_LIBS=OFF \
    -DGGML_NATIVE=OFF \
    -DGGML_METAL="$metal" \
    -DGGML_METAL_EMBED_LIBRARY="$metal" \
    -DWHISPER_BUILD_TESTS=OFF \
    -DWHISPER_BUILD_SERVER=OFF \
    -DWHISPER_SDL2=OFF
  cmake --build "$WORK/build-$arch" --config Release --target whisper-cli -j "$(sysctl -n hw.ncpu)"
}

build_arch arm64 ON
build_arch x86_64 OFF

mkdir -p "$OUT_DIR"
lipo -create -output "$OUT_DIR/whisper-cli" \
  "$WORK/build-arm64/bin/whisper-cli" \
  "$WORK/build-x86_64/bin/whisper-cli"
codesign --force --sign - --identifier org.ggml.whisper-cli "$OUT_DIR/whisper-cli"
chmod 755 "$OUT_DIR/whisper-cli"
cp "$WORK/src/LICENSE" "$OUT_DIR/whisper.cpp-LICENSE.txt"

lipo -info "$OUT_DIR/whisper-cli"
# Fail if anything other than system libraries/frameworks is linked.
# (Dependency lines are indented; per-architecture header lines are not.)
if otool -L "$OUT_DIR/whisper-cli" | grep -E '^[[:space:]]' | grep -v -E '^[[:space:]]+/(usr/lib|System/Library)/' | grep -q .; then
  echo "whisper-cli links non-system libraries:" >&2
  otool -L "$OUT_DIR/whisper-cli" >&2
  exit 1
fi
"$OUT_DIR/whisper-cli" --help >/dev/null 2>&1 && echo "whisper-cli $WHISPER_CPP_VERSION OK"
