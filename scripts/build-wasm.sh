#!/usr/bin/env bash
# Builds release wasm for ME testnet (wasmvm 1.4) without Docker.
# Rust 1.81 is pinned because Rust >= 1.82 emits reference-types/bulk-memory,
# which wasmvm 1.4 rejects. Install once:
#   rustup toolchain install 1.81.0 --profile minimal --target wasm32-unknown-unknown
# Usage: scripts/build-wasm.sh [crate ...]   (default: did-probe humanloop)
#
# wasmd rejects any float instruction at upload. If `wasm-tools` is on PATH (or
# WASM_TOOLS points to it), every artifact is checked and the build fails on
# floats. Install: cargo install wasm-tools, or a release binary from
# https://github.com/bytecodealliance/wasm-tools/releases
set -euo pipefail
cd "$(dirname "$0")/.."

TOOLCHAIN=1.81.0
if [ "$#" -gt 0 ]; then CRATES=("$@"); else CRATES=(did-probe humanloop); fi
WASM_TOOLS="${WASM_TOOLS:-$(command -v wasm-tools || true)}"
mkdir -p artifacts

for crate in "${CRATES[@]}"; do
  RUSTFLAGS="-C link-arg=-s" cargo "+$TOOLCHAIN" build --locked --release --lib \
    --target wasm32-unknown-unknown -p "$crate"
  name="${crate//-/_}"
  cp "target/wasm32-unknown-unknown/release/$name.wasm" "artifacts/$name.wasm"
  if [ -n "$WASM_TOOLS" ]; then
    floats=$("$WASM_TOOLS" print "artifacts/$name.wasm" | grep -cE '(f32|f64)\.' || true)
    if [ "$floats" != "0" ]; then
      echo "ERROR: artifacts/$name.wasm has $floats float instructions; wasmd will reject it." >&2
      echo "       Usual cause: serde untagged/flatten or default Visitor methods (see docs)." >&2
      exit 1
    fi
    echo "$name: no float instructions"
  else
    echo "warning: wasm-tools not found; skipped the float check for $name" >&2
  fi
done

(cd artifacts && sha256sum ./*.wasm > checksums.txt && cat checksums.txt && ls -l ./*.wasm)
