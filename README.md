<h1 align="center">meta-lang IDE</h1>

<p align="center">Edit a specification as structured data. It is proved again after every change, in your browser.</p>

<p align="center">
  <a href="https://karamage.github.io/meta-lang-ide/"><b>Open the IDE</b></a> ·
  <a href="docs/meta-spec.md">Data format</a> ·
  <a href="README.ja.md">日本語</a>
</p>

<p align="center">
  <a href="https://github.com/karamage/meta-lang-ide/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/karamage/meta-lang-ide/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="License: MIT or Apache-2.0" src="https://img.shields.io/badge/license-MIT%2FApache--2.0-blue">
</p>

![A decision table with a missing row is completed, then a gift card bug is replayed and fixed](docs/images/demo.gif)

There is nothing to install and no account. The first visit opens a short tour: six small specs, each with a real bug to find.

## What it does

[meta-lang](https://github.com/karamage/meta-lang) is a specification language with a model checker. Its files hold decision tables, state machines, laws, requirements and architecture rules. This IDE shows such a file as what it is: a set of structures.

| In the spec | In the IDE |
| --- | --- |
| Decision table | A grid. Inputs nobody covered appear as red rows you can add with one click, and conflicting rows are marked. |
| State machine | State, guards, steps and properties as fields, next to a drawn state space you can walk through. |
| Failed property | The counterexample, loaded in a player. Step through it, see which field changed, or branch off with your own move. |
| Components and ADRs | A dependency diagram. Imports in the source files that break a boundary are drawn in red. |
| Anything else | One validated line of source. |

![Two bookings interleave and sell the last seat twice](docs/images/race.png)

The mark next to each declaration says what is known about it:

- ■ proved for every input or reachable state
- ◧ checked, but only on samples or within a bound
- □ nothing checked
- a red split square: refuted or broken

### Structure and text are the same document

A change in a field edits only that part of the text, so your comments survive and undo works across both views. A field is written to the file only when it parses. While you type something incomplete in the text, the structure view keeps the last version that parsed.

### The spec is JSON, too

Every construct has a lossless JSON form with a [published schema](https://karamage.github.io/meta-lang-ide/meta-spec.v1.schema.json). A language model that supports structured output can write a spec that way, and the prover then tells you whether it holds.

```console
$ meta-data to-json shipping.meta | jq -c '.items[2].items[0].rows[0]'
{"cells":["Free","1..=5","false"],"output":"500"}
$ meta-data from-json draft.json > draft.meta
```

See [docs/meta-spec.md](docs/meta-spec.md) for the format and the command line tool.

## Open your own specs

- **A folder on your disk.** Chrome and Edge can read and save it in place. Other browsers can open single files and download the result.
- **A file on GitHub.** Add its path to the address: `https://karamage.github.io/meta-lang-ide/?gh=owner/repo/path/to/spec.meta`. Included files are fetched as well.
- **A link.** *Share* puts the whole project into the URL.

Put a badge in your repository so that readers can open the spec:

```markdown
[![Open in meta-lang IDE](https://karamage.github.io/meta-lang-ide/badge.svg)](https://karamage.github.io/meta-lang-ide/?gh=owner/repo/path/to/spec.meta)
```

Your files stay in the browser. The only network requests are for the IDE itself and for GitHub files you ask for. After the first visit it also works offline.

## Limits

- Commands in a spec (`run`, `bind`) are never executed. Use [`meta check`](https://github.com/karamage/meta-lang) for those, on your machine or in CI.
- A check that takes longer than 20 seconds is stopped. The command line has no such limit.
- State spaces above 400 states have no drawing. You can still step through them.
- Tested in Chromium, Firefox and WebKit. Only Chromium browsers can save to a folder in place.

## Keyboard

| | |
| --- | --- |
| <kbd>⌘K</kbd> / <kbd>Ctrl K</kbd> | Commands, files, declarations, examples |
| <kbd>⌘S</kbd> / <kbd>Ctrl S</kbd> | Save |
| <kbd>⇧⌥F</kbd> | Format |
| <kbd>F12</kbd> or <kbd>⌘</kbd>-click | Go to definition (text) |
| Arrows, <kbd>Enter</kbd> | Move between cells of a table |
| <kbd>Esc</kbd> | Discard what you typed in a field |

## How it works

The unmodified meta-lang compiler (v0.3.2) is compiled to WebAssembly and runs in a worker with an in-memory file system. That is why includes, repository checks and edit contracts behave as they do on the command line. The download is 1.2 MB compressed.

```text
core/   Rust: compiler → JSON for the IDE, and .meta ⇄ meta-spec/v1
web/    TypeScript: React, CodeMirror
specs/  Tour, examples and conformance specs, all run by the tests
```

To run it locally you need Rust (rustup) and Node 22:

```sh
cd web
npm ci
npm run wasm    # build the prover
npm run dev
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the rest.

## License

MIT or Apache-2.0, at your option.
