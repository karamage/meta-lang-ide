#!/bin/sh
# Compile the engine to web/src/engine/core.wasm.
#   scripts/build-wasm.sh          optimized for size (what gets deployed)
#   scripts/build-wasm.sh fast     quick rebuilds while developing
set -eu
cd "$(dirname "$0")/.."
profile=release
[ "${1:-}" = fast ] && profile=wasm-fast
CARGO_TARGET_DIR=target/wasm cargo build -p meta-ide-core --lib --profile "$profile" --target wasm32-wasip1
cp "target/wasm/wasm32-wasip1/$profile/meta_ide_core.wasm" web/src/engine/core.wasm
ls -l web/src/engine/core.wasm
