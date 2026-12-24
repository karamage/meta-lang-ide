# `meta-spec/v1`

A JSON form of a `.meta` file. It holds everything except comments and layout, and converts back to source that means the same.

- [JSON Schema](https://karamage.github.io/meta-lang-ide/meta-spec.v1.schema.json)
- In the IDE: the **Data** panel
- On the command line: `meta-data`

```sh
cargo install --git https://github.com/karamage/meta-lang-ide meta-ide-core --bin meta-data
```

| Command | |
| --- | --- |
| `meta-data to-json [FILE]` | `.meta` source to JSON |
| `meta-data from-json [FILE]` | JSON to formatted `.meta` source |
| `meta-data schema` | print the JSON Schema |

All three write to standard output and read standard input when no file is given. Invalid input ends with exit code 2 and a message that names the place, such as an unknown field.

## Shape

A document is a list of declarations. Each has a `kind`; `spec` and `req` contain further declarations in `items`.

```json
{
  "format": "meta-spec/v1",
  "items": [
    { "kind": "enum", "name": "Plan", "variants": ["Free", "Pro"] },
    {
      "kind": "spec",
      "name": "shipping",
      "items": [
        {
          "kind": "decision",
          "name": "fee",
          "params": [{ "name": "plan", "type": "Plan" }],
          "returns": "Int",
          "rows": [
            { "cells": ["Free"], "output": "500" },
            { "cells": ["Pro"], "output": "0" }
          ]
        }
      ]
    }
  ]
}
```

Structure is JSON down to the level where a formula begins. Formulas, types and table cells are strings in meta-lang syntax (`"balance + spent <= paid"`, `"Int where self in 0..=60"`, `"> 5"`), because that is how people and language models write them best. Text such as titles and reasons is plain text without quotes.

## Letting a language model write a spec

1. Give the model the schema as its output format, together with your policy in prose.
2. Convert the answer with `meta-data from-json`.
3. Run `meta verify` on the result, or paste the JSON into the Data panel.
4. If a check fails, send the message back. A counterexample says exactly which case the draft got wrong.

A spec that verifies is consistent and complete in the ways meta-lang checks. Whether it says what you meant is still for you to read, which is what the structure view is for.
