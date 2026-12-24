//! Holds the engine to its promises on real specs: the structured view loses
//! nothing, and the tour's bugs are real bugs with real fixes.

use std::path::{Path, PathBuf};

use meta_ide_core::{data, engine};
use serde_json::{json, Value};

fn specs() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../specs")
}

fn meta_files(dir: &Path, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).unwrap() {
        let p = e.unwrap().path();
        if p.is_dir() {
            meta_files(&p, out);
        } else if p.extension().is_some_and(|x| x == "meta") {
            out.push(p);
        }
    }
}

fn all() -> Vec<(String, String)> {
    let mut files = Vec::new();
    meta_files(&specs(), &mut files);
    files.sort();
    assert!(files.len() >= 20, "found only {}", files.len());
    files
        .into_iter()
        .map(|p| {
            let name = p.strip_prefix(specs()).unwrap().display().to_string();
            (name, std::fs::read_to_string(&p).unwrap())
        })
        .collect()
}

fn ask(root: &Path, req: Value) -> Value {
    let v = engine::dispatch(root, &req);
    assert!(v.get("error").is_none(), "{req} -> {}", v["error"]);
    v["ok"].clone()
}

fn analyze(text: &str) -> Value {
    let dir = tempfile::tempdir().unwrap();
    ask(
        dir.path(),
        json!({ "op": "sync", "files": { "t.meta": text } }),
    );
    ask(dir.path(), json!({ "op": "analyze", "path": "t.meta" }))
}

/// Diagnostics and proofs without anything that depends on layout or time.
fn meaning(v: &Value) -> Value {
    let mut proof = v["proof"].clone();
    proof["us"] = Value::Null;
    let diags: Vec<_> = v["diagnostics"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| json!([d["code"], d["message"]]))
        .collect();
    json!({ "proof": proof, "diagnostics": diags, "missing": v["missing"] })
}

#[test]
fn source_to_data_to_source_keeps_the_data() {
    for (name, text) in all() {
        // Format first: `meta fmt` also drops redundant parentheses.
        let tidy = ask(Path::new("."), json!({ "op": "format", "text": text }));
        let before = engine::to_data(tidy.as_str().unwrap()).unwrap();
        let back = engine::from_data(&before, None).unwrap_or_else(|e| panic!("{name}: {e}"));
        let after = engine::to_data(back.as_str().unwrap()).unwrap();
        assert_eq!(before, after, "{name}");
    }
}

#[test]
fn source_to_data_to_source_keeps_the_meaning() {
    for (name, text) in all() {
        let data = engine::to_data(&text).unwrap();
        let back = engine::from_data(&data, None).unwrap();
        assert_eq!(
            meaning(&analyze(&text)),
            meaning(&analyze(back.as_str().unwrap())),
            "{name}"
        );
    }
}

#[test]
fn leaves_point_at_their_own_text() {
    fn walk(v: &Value, units: &[u16], name: &str, seen: &mut usize) {
        match v {
            Value::Object(o) => {
                if let (Some(Value::String(t)), Some(s)) = (o.get("v"), o.get("s")) {
                    let at = |i: usize| s[i].as_u64().unwrap() as usize;
                    let got = String::from_utf16(&units[at(0)..at(1)]).unwrap();
                    // Decoded strings differ from their literal by the quotes.
                    assert!(
                        &got == t || got.starts_with('"'),
                        "{name}: `{t}` points at `{got}`"
                    );
                    *seen += 1;
                }
                o.values().for_each(|v| walk(v, units, name, seen));
            }
            Value::Array(a) => a.iter().for_each(|v| walk(v, units, name, seen)),
            _ => {}
        }
    }
    for (name, text) in all() {
        let units: Vec<u16> = text.encode_utf16().collect();
        let mut seen = 0;
        walk(&analyze(&text)["doc"], &units, &name, &mut seen);
        assert!(seen > 5, "{name}: only {seen} leaves");
    }
}

#[test]
fn expression_leaves_are_whole_expressions() {
    let v =
        analyze(&std::fs::read_to_string(specs().join("conformance/kitchen_sink.meta")).unwrap());
    let text = v["doc"].to_string();
    for e in [
        "(b.size + 1) * (b.size + scale)",
        "(n == 0 or n == 5) and phase == Red",
        "(n + 1) * 2",
        "always (n >= 0 implies possibly n >= 0)",
        "expect n == 1 and (phase == Green)",
    ] {
        assert!(text.contains(&format!("\"v\":\"{e}\"")), "lost `{e}`");
    }
}

#[test]
fn editing_data_keeps_comments_of_untouched_declarations() {
    let text = std::fs::read_to_string(specs().join("examples/escrow.meta")).unwrap();
    let mut data = engine::to_data(&text).unwrap();
    assert_eq!(data["items"][0]["name"], "Status");
    data["items"][2]["variants"] = json!(["Free", "Pro", "Team"]);
    let out = engine::from_data(&data, Some(&text)).unwrap();
    let out = out.as_str().unwrap();
    assert!(out.contains("type Plan = Free | Pro | Team"));
    assert_eq!(
        out.replace("Free | Pro | Team", "Free | Pro"),
        text,
        "only the edited declaration may change"
    );
}

#[test]
fn data_from_a_language_model_is_accepted_or_explained() {
    let doc = json!({ "format": "meta-spec/v1", "items": [
        { "kind": "enum", "name": "Plan", "variants": ["Free", "Pro"] },
        { "kind": "spec", "name": "s", "items": [
            { "kind": "decision", "name": "limit", "returns": "Int",
              "params": [{ "name": "plan", "type": "Plan" }],
              "rows": [{ "cells": ["Free"], "output": 1 }, { "cells": ["Pro"], "output": 10 }] }
        ]}
    ]});
    let text = engine::from_data(&doc, None).unwrap();
    let v = analyze(text.as_str().unwrap());
    assert_eq!(v["proof"]["decisions"][0]["exhaustive"], true, "{text}");

    let bad = json!({ "items": [{ "kind": "decison" }] });
    let err = engine::from_data(&bad, None).unwrap_err();
    assert!(err.contains("decison"), "{err}");

    let mut typo = doc.clone();
    typo["items"][1]["items"][0]["polcy"] = json!("first_match");
    let err = engine::from_data(&typo, None).unwrap_err();
    assert!(err.contains("items[1].items[0].polcy"), "{err}");
}

#[test]
fn missing_rows_close_the_table() {
    let text = std::fs::read_to_string(specs().join("tour/1-shipping.meta")).unwrap();
    let v = analyze(&text);
    assert_eq!(v["missing"]["fee"], json!([["Team", "21..=30", "_"]]));

    let wide = "type P = A | B | C\nspec s {\n decision d(p: P, n: Int where self in 0..=20, b: Bool) -> Int {\n | p | n | b | -> | r |\n | A | 3..=7 | true | -> | 1 |\n | B, C | < 10 | _ | -> | 2 |\n }\n}\n";
    let v = analyze(wide);
    let rows = v["missing"]["d"].as_array().unwrap();
    let extra: String = rows
        .iter()
        .map(|r| {
            let cells: Vec<_> = r
                .as_array()
                .unwrap()
                .iter()
                .map(|c| c.as_str().unwrap())
                .collect();
            format!(" | {} | -> | 9 |\n", cells.join(" | "))
        })
        .collect();
    let fixed = wide.replace(" }\n}\n", &format!("{extra} }}\n}}\n"));
    let v = analyze(&fixed);
    assert_eq!(v["diagnostics"], json!([]), "{fixed}");
    assert!(
        rows.len() <= 5,
        "{} rows is not a tidy fix: {rows:?}",
        rows.len()
    );
}

#[test]
fn every_tour_bug_is_found_and_every_fix_is_accepted() {
    let tour: Value =
        serde_json::from_str(&std::fs::read_to_string(specs().join("tour/tour.json")).unwrap())
            .unwrap();
    for step in tour.as_array().unwrap() {
        if step["code"] == "check" {
            continue;
        }
        let path = step["path"].as_str().unwrap();
        let text = std::fs::read_to_string(specs().join("tour").join(path)).unwrap();
        let v = analyze(&text);
        assert_eq!(v["diagnostics"][0]["code"], step["code"], "{path}: {v}");
        let (from, to) = (
            step["fix"][0].as_str().unwrap(),
            step["fix"][1].as_str().unwrap(),
        );
        assert!(text.contains(from), "{path}: nothing to fix");
        let v = analyze(&text.replace(from, to));
        assert_eq!(
            v["diagnostics"],
            json!([]),
            "{path}: the fix does not verify"
        );
    }
}

#[test]
fn a_failing_machine_still_has_a_state_graph() {
    let text = std::fs::read_to_string(specs().join("tour/4-last-seat.meta")).unwrap();
    let v = analyze(&text);
    let m = &v["proof"]["machines"][0];
    assert_eq!(m["proved"], false);
    assert!(m["graph"]["states"].as_array().unwrap().len() > 3, "{m}");
}

#[test]
fn repository_checks_find_the_forbidden_import() {
    let root = specs().join("tour/boundary");
    let v = ask(&root, json!({ "op": "check", "path": "gate.meta" }));
    assert_eq!(v["passed"], false);
    let text = v.to_string();
    assert!(text.contains("src/domain/price.ts"), "{text}");
    let c = ask(
        &root,
        json!({ "op": "contract", "path": "gate.meta", "file": "src/domain/price.ts" }),
    );
    assert!(c["markdown"].as_str().unwrap().contains("PURE_DOMAIN"));
}

#[test]
fn fragments_cannot_smuggle_in_other_declarations() {
    let root = Path::new(".");
    let check = |kind: &str, text: &str| {
        ask(
            root,
            json!({ "op": "fragment", "kind": kind, "text": text }),
        )
    };
    for (kind, text) in [
        ("expr", "a and (b or c)"),
        ("expr", "if x then 1 else 2"),
        ("type", "Int where self in 0..=9"),
        ("cell", "Free, Pro"),
        ("cell", "1..=5"),
        ("formula", "a == 1 leads_to b == 2"),
        ("ident", "Order"),
        ("step", "reject pay(amount: 1)"),
        ("globs", "\"src/**\", rust"),
    ] {
        assert_eq!(check(kind, text), Value::Null, "{kind}: {text}");
    }
    for (kind, text) in [
        ("expr", ""),
        ("expr", "a and"),
        ("expr", "1) fn g() -> Int = (2"),
        ("expr", "1 // note"),
        ("type", "Int, y: Int"),
        ("cell", "1 | 2"),
        ("ident", "a b"),
        ("ident", "A = Int type B"),
        ("formula", "a } property Q { b"),
        ("globs", "\"a\" tier critical"),
    ] {
        assert_ne!(check(kind, text), Value::Null, "{kind}: {text}");
    }
}

#[test]
fn paths_stay_inside_the_workspace() {
    let dir = tempfile::tempdir().unwrap();
    for bad in ["../x", "/etc/passwd", "a/../../x", ""] {
        let v = engine::dispatch(dir.path(), &json!({ "op": "sync", "files": { bad: "x" } }));
        assert!(v.get("error").is_some(), "{bad} was accepted");
    }
}

#[test]
fn published_schema_is_current() {
    let path = specs().join("../web/public/meta-spec.v1.schema.json");
    let want = serde_json::to_string_pretty(&data::schema()).unwrap() + "\n";
    if std::env::var_os("UPDATE_SCHEMA").is_some() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, &want).unwrap();
    }
    let have = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        have == want,
        "run `UPDATE_SCHEMA=1 cargo test` and commit the result"
    );
}

#[test]
fn eval_trace_and_language_server_answer() {
    let root = specs().join("examples");
    let v = ask(
        &root,
        json!({ "op": "eval", "path": "escrow.meta", "expr": "fee(Free, 2_000)" }),
    );
    assert_eq!(v, "50");
    let v = ask(
        &root,
        json!({ "op": "trace", "path": "escrow.meta", "machine": "Escrow", "steps": ["deposit(amount: 100)"] }),
    );
    assert_eq!(v["extensions"].as_array().unwrap().len(), 3, "{v}");
    let v = ask(
        &root,
        json!({ "op": "lsp", "path": "escrow.meta", "method": "textDocument/hover",
                "params": { "position": { "line": 4, "character": 6 } } }),
    );
    assert!(v.to_string().contains("Status"), "{v}");
}

#[test]
fn formatting_never_changes_the_meaning() {
    let spec = |p: &str| {
        format!("type C = A | B | D\nspec s {{ machine M {{ state {{ c: C }} init {{ c: A }} property P {{ {p} }} fair action go() {{ require c == A step {{ c = D }} }} }} }}")
    };
    let fmt =
        |p: &str| engine::dispatch(Path::new("."), &json!({ "op": "format", "text": spec(p) }));
    assert!(fmt("eventually (c == B or c == D)").get("ok").is_some());
    // meta fmt 0.3.1 dropped these parentheses, and the property verified.
    for (p, want) in [
        (
            "(eventually c == B) or c == D",
            "(eventually c == B) or c == D",
        ),
        (
            "(c == A or c == B) and eventually c == D",
            "((c == A) or (c == B)) and eventually c == D",
        ),
        (
            "always ((c == A implies c == B) implies c == D)",
            "always ((c == A) implies (c == B)) implies (c == D)",
        ),
    ] {
        let v = fmt(p);
        assert!(
            v["ok"].as_str().is_some_and(|out| out.contains(want)),
            "{v}"
        );
    }
}
