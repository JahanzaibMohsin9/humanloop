#!/usr/bin/env bash
# Reproducible CosmWasm build inside a pinned Rust 1.81.0 Linux container.
# Matches artifacts/checksums.txt byte-for-byte on any host architecture.
set -euo pipefail
cd "$(dirname "$0")/.."

CHECK_ONLY=0
if [ "${1:-}" = "--check" ]; then
  CHECK_ONLY=1
fi

IMAGE="rust:1.81.0-slim-bookworm"
OUT_DIR="artifacts"
if [ "$CHECK_ONLY" -eq 1 ]; then
  OUT_DIR=".repro-check"
  rm -rf "$OUT_DIR"
fi

docker run --rm \
  --platform linux/amd64 \
  -v "$PWD:/workspace" \
  -w /workspace \
  "$IMAGE" \
  bash /workspace/scripts/_docker-build.sh "$OUT_DIR"

if [ "$CHECK_ONLY" -eq 1 ]; then
  diff -u artifacts/checksums.txt "$OUT_DIR/checksums.txt"
  echo "Reproducible build verified: every artifact matches artifacts/checksums.txt byte-for-byte."
  rm -rf "$OUT_DIR"
fi
