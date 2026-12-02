#!/usr/bin/env bash
# Builds a universal (arm64 + x86_64), ad-hoc signed sat-helper and copies it to
# src/bin/sat-helper so `npm run dist` bundles it into the .jpl.
# Requires macOS with Xcode (or the Command Line Tools) installed.
set -euo pipefail

cd "$(dirname "$0")"
OUT_DIR="../src/bin"
PRODUCT="sat-helper"
IDENTIFIER="io.github.cristobaldupuis.sat-helper"

bins=()
for arch in arm64 x86_64; do
  swift build -c release --arch "$arch"
  bins+=("$(swift build -c release --arch "$arch" --show-bin-path)/$PRODUCT")
done

mkdir -p "$OUT_DIR"
lipo -create -output "$OUT_DIR/$PRODUCT" "${bins[@]}"
# Re-sign after lipo. Ad-hoc is enough to run on Apple Silicon; TCC keys the
# permission grant to this signature, so each new build asks again.
codesign --force --sign - --identifier "$IDENTIFIER" "$OUT_DIR/$PRODUCT"
chmod 755 "$OUT_DIR/$PRODUCT"

lipo -info "$OUT_DIR/$PRODUCT"
codesign -dv "$OUT_DIR/$PRODUCT" 2>&1 | grep -E 'Identifier|Format|Info.plist' || true
