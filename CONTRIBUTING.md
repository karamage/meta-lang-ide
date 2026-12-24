# Contributing

Bug reports with a share link are the most useful kind: the link contains the whole project.

## Set up

You need Rust through rustup (the toolchain file selects the version and the `wasm32-wasip1` target) and Node 22.

```sh
cd web
npm ci
npm run wasm -- fast   # quick build of the prover; without `fast` it is optimized for size
npm run dev
```

## Checks

CI runs all of these:

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cd web
npm test               # model layer, against the real WebAssembly
npm run build
npx playwright install chromium-headless-shell firefox webkit
npm run e2e            # the built app, including accessibility scans
```

## Where things are

- `core/src/lift.rs` turns the compiler's syntax tree into data with source positions; `render.rs` goes the other way. A new language construct needs both, plus a line in `specs/conformance/kitchen_sink.meta`, which the round-trip tests read.
- `core/src/engine.rs` holds every operation the web side can call.
- `web/src/model/` is plain functions over text, positions and traces.
- `web/src/state/controller.ts` is the only place that changes text or talks to the prover.
- `web/src/structure/` draws declarations. A field is a `Slot`: it owns one piece of source and refuses to write anything that does not parse.

After changing `core/src/data.rs`, refresh the published schema with `UPDATE_SCHEMA=1 cargo test`. Changes to the format must stay backwards compatible within `v1`.

Interface text lives in `web/src/i18n.ts`, English and Japanese side by side.
