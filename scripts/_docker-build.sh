#!/usr/bin/env bash
set -euo pipefail
OUT_DIR="${1:-artifacts}"
rustup target add wasm32-unknown-unknown >/dev/null
export CARGO_HOME=/cargo
export RUSTFLAGS="-C link-arg=-s --remap-path-prefix=/workspace=/src --remap-path-prefix=/cargo=/cargo"
mkdir -p "$OUT_DIR"
for crate in did-probe humanloop humanloop-release-gate; do
  cargo build --locked --release --lib --target wasm32-unknown-unknown -p "$crate"
  name="${crate//-/_}"
  cp "target/wasm32-unknown-unknown/release/$name.wasm" "$OUT_DIR/$name.wasm"
done
(cd "$OUT_DIR" && sha256sum ./did_probe.wasm ./humanloop.wasm ./humanloop_release_gate.wasm > checksums.txt && cat checksums.txt && ls -lh ./*.wasm)
chmod -R a+rwX "$OUT_DIR"
