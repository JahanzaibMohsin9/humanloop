#!/usr/bin/env bash
# Builds release wasm for ME testnet (wasmvm 1.4) without Docker.
# Rust 1.81 is pinned because Rust >= 1.82 emits reference-types/bulk-memory,
# which wasmvm 1.4 rejects. Install once:
#   rustup toolchain install 1.81.0 --profile minimal --target wasm32-unknown-unknown
# Usage: scripts/build-wasm.sh [crate ...]   (default: did-probe)
set -euo pipefail
cd "$(dirname "$0")/.."

TOOLCHAIN=1.81.0
CRATES=("${@:-did-probe}")
mkdir -p artifacts

for crate in "${CRATES[@]}"; do
  RUSTFLAGS="-C link-arg=-s" cargo "+$TOOLCHAIN" build --locked --release --lib \
    --target wasm32-unknown-unknown -p "$crate"
  name="${crate//-/_}"
  cp "target/wasm32-unknown-unknown/release/$name.wasm" "artifacts/$name.wasm"
done

(cd artifacts && sha256sum ./*.wasm > checksums.txt && cat checksums.txt && ls -l ./*.wasm)
