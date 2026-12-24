//! The operations the IDE calls. Every request is `{"op": ..., ...}` and every
//! answer is JSON; nothing is remembered between calls except the files under
//! `root`, so a restarted engine only needs a fresh `sync`.

use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

use meta_lang::compile::{compile_with_dir, compile_with_overrides};
use meta_lang::diag::{Diagnostic, Source};
use meta_lang::driver::Loaded;
use meta_lang::emit::{emit_with_coverage, Emit};
use meta_lang::engine::{self, Options};
use meta_lang::intel::{contract, reconcile};
use meta_lang::ir::Gate;
use meta_lang::lsp::LspState;
use meta_lang::sema::{self, eval_expr, EvalCtx, SemanticModel, Ty};
use meta_lang::syntax::ast::{self, MachineDecl, SpecItem, TypeExpr};
use meta_lang::syntax::{parse, parse_expr_str};
use meta_lang::verify::machine::{sim, verify_machine_with_overrides};
use meta_lang::verify::{verify_model_with_overrides, StateGraph, VerifyOverrides};
use serde_json::{json, Value};

use crate::data::{self, Decl, Document};
use crate::lift::{lift, Utf16};
use crate::{gaps, render};

type Res = Result<Value, String>;

pub fn dispatch(root: &Path, req: &Value) -> Value {
    match run(root, req) {
        Ok(v) => json!({ "ok": v }),
        Err(e) => json!({ "error": e }),
    }
}

fn arg<'a>(req: &'a Value, key: &str) -> Result<&'a str, String> {
    req.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("missing `{key}`"))
}

fn run(root: &Path, req: &Value) -> Res {
    match arg(req, "op")? {
        "sync" => sync(root, req),
        "analyze" => analyze(root, arg(req, "path")?),
        "format" => format(arg(req, "text")?),
        "fragment" => fragment(arg(req, "kind")?, arg(req, "text")?),
        "toData" => to_data(arg(req, "text")?),
        "fromData" => from_data(&req["data"], req.get("base").and_then(Value::as_str)),
        "renderDecl" => {
            let d: Decl = serde_json::from_value(req["decl"].clone()).map_err(|e| e.to_string())?;
            Ok(render::decl(&d).into())
        }
        "schema" => Ok(data::schema()),
        "eval" => eval(root, arg(req, "path")?, arg(req, "expr")?),
        "trace" => trace(root, req),
        "simulate" => simulate(root, req),
        "check" => check(root, arg(req, "path")?),
        "contract" => {
            let (loaded, gate) = gate(root, arg(req, "path")?)?;
            let c = contract::build(&gate, &loaded.spec_rel, root, arg(req, "file")?);
            Ok(json!({ "contract": c, "markdown": contract::render_markdown(&c) }))
        }
        "export" => {
            let kind = arg(req, "kind")?;
            let what = Emit::parse(kind).ok_or_else(|| format!("unknown export `{kind}`"))?;
            let (loaded, gate) = gate(root, arg(req, "path")?)?;
            let out = emit_with_coverage(&gate, &loaded.spec_rel, what);
            Ok(json!({ "text": out.text, "coverage": out.coverage.map(|c| c.summary()) }))
        }
        "lsp" => lsp(root, req),
        other => Err(format!("unknown op `{other}`")),
    }
}

/// A workspace-relative path that cannot climb out of `root`.
fn inside(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel);
    let safe = p
        .components()
        .all(|c| matches!(c, Component::Normal(_) | Component::CurDir));
    if safe && !rel.is_empty() {
        Ok(root.join(p))
    } else {
        Err(format!("`{rel}` is not a path inside the workspace"))
    }
}

/// Write (`text`) or delete (`null`) workspace files.
fn sync(root: &Path, req: &Value) -> Res {
    let files = req["files"].as_object().ok_or("missing `files`")?;
    for (rel, text) in files {
        let path = inside(root, rel)?;
        match text.as_str() {
            Some(t) => {
                if let Some(dir) = path.parent() {
                    std::fs::create_dir_all(dir).map_err(|e| format!("{rel}: {e}"))?;
                }
                std::fs::write(&path, t).map_err(|e| format!("{rel}: {e}"))?;
            }
            None => {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
    Ok(files.len().into())
}

fn load(root: &Path, rel: &str) -> Result<Loaded, String> {
    let path = inside(root, rel)?;
    let text = std::fs::read_to_string(&path).map_err(|e| format!("{rel}: {e}"))?;
    Ok(Loaded {
        src: Source::new(rel, text),
        spec_dir: path.parent().unwrap_or(root).to_path_buf(),
        root: root.to_path_buf(),
        spec_rel: rel.to_string(),
    })
}

fn first_error(diags: &[Diagnostic]) -> String {
    diags
        .iter()
        .find(|d| d.is_error())
        .map(|d| format!("{}: {}", d.code, d.message))
        .unwrap_or_else(|| "the spec does not compile".into())
}

fn gate(root: &Path, rel: &str) -> Result<(Loaded, Gate), String> {
    let loaded = load(root, rel)?;
    let compiled = compile_with_dir(&loaded.src, Some(&loaded.spec_dir));
    match compiled.gate {
        Some(g) => Ok((loaded, g)),
        None => Err(first_error(&compiled.diagnostics)),
    }
}

fn model(root: &Path, rel: &str) -> Result<SemanticModel, String> {
    let loaded = load(root, rel)?;
    let parsed = parse(&loaded.src.text);
    if parsed.diagnostics.iter().any(Diagnostic::is_error) {
        return Err(first_error(&parsed.diagnostics));
    }
    let analyzed = sema::analyze(&parsed.file, Some(&loaded.spec_dir));
    if analyzed.diagnostics.iter().any(Diagnostic::is_error) {
        return Err(first_error(&analyzed.diagnostics));
    }
    Ok(analyzed.model)
}

fn diag_json(d: &Diagnostic, src: &Source, map: &Utf16) -> Value {
    let (line, col) = src.line_col(d.span.start);
    json!({
        "severity": d.severity,
        "code": d.code,
        "message": d.message,
        "span": map.span(d.span),
        "line": line,
        "col": col,
        "label": d.label,
        "help": d.help,
        "notes": d.notes,
        "secondary": d.secondary.as_ref().map(|(s, l)| json!({ "span": map.span(*s), "label": l })),
    })
}

/// Everything the editor shows, from one compile: structure, diagnostics,
/// proofs, state graphs and the rows that would complete a decision table.
fn analyze(root: &Path, rel: &str) -> Res {
    let loaded = load(root, rel)?;
    let src = &loaded.src;
    let map = Utf16::new(&src.text);
    let parsed = parse(&src.text);
    let mut diags = parsed.diagnostics;
    if diags.iter().any(Diagnostic::is_error) {
        let list: Vec<_> = diags.iter().map(|d| diag_json(d, src, &map)).collect();
        return Ok(json!({ "syntax": false, "diagnostics": list }));
    }
    let doc = lift(&src.text, &parsed.file);
    let analyzed = sema::analyze(&parsed.file, Some(&loaded.spec_dir));
    let typed = !analyzed.diagnostics.iter().any(Diagnostic::is_error);
    diags.extend(analyzed.diagnostics);
    let model = analyzed.model;

    let mut proof = json!({ "laws": [], "decisions": [], "machines": [], "us": 0, "typed": typed });
    if typed {
        let strict = !is_prototype(&parsed.file);
        let v = verify_model_with_overrides(&model, strict, &VerifyOverrides::default());
        diags.extend(v.diagnostics);
        proof = proof_json(&v.proof, &model);

        // Lowering the gate checks globs, regexes, ids and tier policy. It
        // also verifies again, so shrink that search and drop its verdicts.
        let quick = VerifyOverrides {
            depth: Some(0),
            max_states: Some(1),
            ..VerifyOverrides::default()
        };
        let lowered = compile_with_overrides(src, Some(&loaded.spec_dir), &quick);
        let known: Vec<_> = diags.iter().map(|d| (d.code, d.span)).collect();
        diags.extend(lowered.diagnostics.into_iter().filter(|d| {
            !d.code.starts_with("E05")
                && !d.code.starts_with("W05")
                && !known.contains(&(d.code, d.span))
        }));
    }
    diags.sort_by_key(|d| (!d.is_error(), d.span.start));

    let missing: BTreeMap<&str, Vec<Vec<String>>> = model
        .decisions
        .iter()
        .filter_map(|(_, d)| {
            let rows = gaps::missing_rows(d, &model)?;
            (!rows.is_empty()).then_some((d.name.name.as_str(), rows))
        })
        .collect();
    let enums: BTreeMap<&str, &Vec<String>> = model
        .enums
        .iter()
        .map(|(k, e)| (k.as_str(), &e.variants))
        .collect();
    let types: BTreeMap<&str, String> = model
        .aliases
        .iter()
        .map(|(k, t)| (k.as_str(), t.base().display()))
        .collect();
    let list: Vec<_> = diags.iter().map(|d| diag_json(d, src, &map)).collect();
    Ok(json!({
        "syntax": true,
        "doc": doc,
        "diagnostics": list,
        "proof": proof,
        "missing": missing,
        "enums": enums,
        "aliases": types,
        "records": model.records.iter().map(|(k, r)| (k.clone(), json!(r.field_order))).collect::<serde_json::Map<_, _>>(),
        "fns": model.fns.keys().collect::<Vec<_>>(),
    }))
}

fn is_prototype(file: &ast::File) -> bool {
    file.items.iter().any(|i| {
        matches!(i, ast::Item::Spec(s) if s.items.iter().any(
            |i| matches!(i, SpecItem::Tier(t, _) if t.name == "prototype")))
    })
}

fn proof_json(p: &meta_lang::verify::ProofCertificate, model: &SemanticModel) -> Value {
    let machines: Vec<Value> = model
        .machines
        .iter()
        .map(|(_, decl)| {
            let name = &decl.name.name;
            match p.machines.iter().find(|m| &m.name == name) {
                Some(m) => json!({
                    "name": name,
                    "proved": true,
                    "verdict": m.verdict(),
                    "states": m.reachable_states,
                    "transitions": m.transitions_explored,
                    "exhaustive": m.exhaustive,
                    "bounds": m.bounds,
                    "invariants": m.invariants_proved,
                    "rules": m.transitions_proved,
                    "liveness": m.liveness_proved,
                    "goals": m.reachable_witnesses,
                    "scenarios": m.scenarios_passed,
                    "markov": m.markov,
                    "graph": m.graph,
                }),
                None => json!({
                    "name": name,
                    "proved": false,
                    "graph": explore(decl, model),
                }),
            }
        })
        .collect();
    let laws: Vec<Value> = p
        .laws
        .iter()
        .map(|l| {
            json!({ "name": l.name, "verdict": l.verdict(), "exhaustive": l.exhaustive, "vacuous": l.vacuous })
        })
        .collect();
    let decisions: Vec<Value> = p
        .decisions
        .iter()
        .map(|d| {
            let vectors: Vec<Value> = d
                .vectors
                .iter()
                .map(|v| {
                    let args: Vec<String> = v.args.iter().map(|(_, a)| a.display()).collect();
                    json!({ "row": v.row_index, "args": args, "expected": v.expected.display() })
                })
                .collect();
            json!({ "name": d.name, "verdict": d.verdict(), "exhaustive": d.exhaustive, "vectors": vectors })
        })
        .collect();
    json!({ "laws": laws, "decisions": decisions, "machines": machines, "us": p.duration_us, "typed": true })
}

/// The state graph of a machine that failed verification: the same behaviour
/// with nothing left to violate, so the counterexample can be drawn in context.
fn explore(decl: &MachineDecl, model: &SemanticModel) -> Option<Box<StateGraph>> {
    let mut m = decl.clone();
    m.invariants.clear();
    m.properties.clear();
    m.transitions.clear();
    m.reachables.clear();
    m.expects.clear();
    m.scenarios.clear();
    for a in &mut m.actions {
        if !a.steps.is_empty() {
            a.ensure = None;
        }
    }
    let mut cfg = m.verify_cfg.take().unwrap_or_else(|| {
        Box::new(ast::VerifyCfg {
            depth: None,
            max_states: None,
            deadlocks: None,
            reachability: None,
            threads: None,
            crashes: None,
            span: decl.span,
        })
    });
    cfg.deadlocks = Some((false, decl.span));
    cfg.reachability = Some((false, decl.span));
    m.verify_cfg = Some(cfg);
    let run = |m: &MachineDecl, limits: &VerifyOverrides| {
        verify_machine_with_overrides(None, m, model, false, limits, &mut Vec::new())
            .and_then(|v| v.graph)
    };
    run(&m, &VerifyOverrides::default()).or_else(|| {
        // A step drives a field outside its type. Drop the refinements and
        // look at a bounded neighbourhood instead.
        for f in &mut m.state {
            if let Some(base) = carrier(&f.ty, model) {
                f.ty = TypeExpr::Named(ast::Ident {
                    name: base.into(),
                    span: f.span,
                });
            }
        }
        let near = VerifyOverrides {
            depth: Some(8),
            max_states: Some(120),
            ..VerifyOverrides::default()
        };
        run(&m, &near)
    })
}

/// The unrefined scalar type behind `ty`, when there is one.
fn carrier(ty: &TypeExpr, model: &SemanticModel) -> Option<&'static str> {
    match model.resolve_type_expr_pure(ty)?.base() {
        Ty::Int => Some("Int"),
        Ty::Str => Some("Str"),
        Ty::Bool => Some("Bool"),
        _ => None,
    }
}

fn format(text: &str) -> Res {
    let out = meta_lang::fmt::format(text).map_err(|d| first_error(&d))?;
    if skeleton(text) == skeleton(&out) {
        Ok(out.into())
    } else {
        Err("formatting would change what this spec means, so the text was left alone".into())
    }
}

/// The syntax tree without positions or comments. `meta fmt` 0.3.1 drops the
/// parentheses of `(eventually p) or q`, which then parses as
/// `eventually (p or q)`; comparing trees catches that and anything like it.
fn skeleton(text: &str) -> String {
    let mut file = parse(text).file;
    file.comments.clear();
    let debug = format!("{file:?}");
    let mut out = String::with_capacity(debug.len());
    let mut rest = debug.as_str();
    while let Some(i) = rest.find("Span { start: ") {
        out.push_str(&rest[..i]);
        rest = rest[i..].split_once('}').map_or("", |(_, r)| r);
    }
    out.push_str(rest);
    // Table rows also remember their line number.
    let mut clean = String::with_capacity(out.len());
    for part in out.split("line: ") {
        clean.push_str(part.trim_start_matches(|c: char| c.is_ascii_digit()));
    }
    clean
}

/// Is `text` one complete expression, type, pattern, ...? The structure editor
/// asks before it commits a field, so it can never write a syntax error.
fn fragment(kind: &str, text: &str) -> Res {
    let (pre, post) = match kind {
        "expr" => ("fn f() -> Int = (", ")"),
        "type" => ("type X = ", ""),
        "ident" => ("type ", " = Int"),
        "value" => ("let x = ", ""),
        "formula" => ("spec s { machine M { property P { ", " } } }"),
        "cell" => (
            "spec s { decision d(a: Int) -> Int {\n| a | -> | r |\n| ",
            " | -> | 0 |\n} }",
        ),
        "step" => ("spec s { machine M { scenario S { ", " } } }"),
        "quant" => ("spec s { machine M { expect ", " } }"),
        "expect" => ("spec s { run \"x\" expect { ", " } }"),
        "globs" => ("spec s { protect ", " }"),
        "decl" => ("spec s { ", " }"),
        _ => return Err(format!("unknown fragment kind `{kind}`")),
    };
    if text.trim().is_empty() {
        return Ok("this cannot be empty".into());
    }
    if kind == "cell" && text.contains('\n') {
        return Ok("a table cell is a single line".into());
    }
    if text.contains("//") && parse(text).file.comments.iter().any(|_| true) {
        return Ok("comments belong in the text view".into());
    }
    // Brackets must balance inside the fragment, or it could close the
    // template's own block and smuggle in a second declaration.
    let mut open = Vec::new();
    use meta_lang::syntax::lexer::TokenKind as T;
    for t in meta_lang::syntax::lexer::lex(text).tokens {
        match t.kind {
            T::LParen | T::LBrace | T::LBracket => open.push(t.kind),
            T::RParen | T::RBrace | T::RBracket => {
                let want = match t.kind {
                    T::RParen => T::LParen,
                    T::RBrace => T::LBrace,
                    _ => T::LBracket,
                };
                if open.pop() != Some(want) {
                    return Ok("unbalanced brackets".into());
                }
            }
            _ => {}
        }
    }
    if !open.is_empty() {
        return Ok("unbalanced brackets".into());
    }
    let parsed = parse(&format!("{pre}{text}{post}"));
    if let Some(d) = parsed.diagnostics.iter().find(|d| d.is_error()) {
        return Ok(d.message.clone().into());
    }
    let one = match parsed.file.items.as_slice() {
        [ast::Item::Spec(s)] => kind == "decl" || s.items.len() == 1,
        [ast::Item::Type(t)] if kind == "type" => matches!(t.def, ast::TypeDef::Alias(_)),
        [ast::Item::Type(t)] => t.name.name == text.trim(),
        [_] => true,
        _ => false,
    };
    Ok(if one {
        Value::Null
    } else {
        "expected a single value".into()
    })
}

fn parse_doc(text: &str) -> Result<Document, String> {
    let parsed = parse(text);
    if parsed.diagnostics.iter().any(Diagnostic::is_error) {
        return Err(first_error(&parsed.diagnostics));
    }
    Ok(lift(text, &parsed.file))
}

/// Source text to plain `meta-spec/v1` JSON.
pub fn to_data(text: &str) -> Res {
    let v = serde_json::to_value(parse_doc(text)?).map_err(|e| e.to_string())?;
    Ok(data::strip_spans(v))
}

/// `meta-spec/v1` JSON to formatted source. With `base`, declarations that did
/// not change keep their original text, comments included.
pub fn from_data(v: &Value, base: Option<&str>) -> Res {
    let doc = data::read(v)?;
    let text = match base.and_then(|b| Some((b, parse_doc(b).ok()?))) {
        Some((b, old)) => patch(b, &old, &doc).unwrap_or_else(|| render::document(&doc)),
        None => render::document(&doc),
    };
    if let Some(d) = parse(&text).diagnostics.iter().find(|d| d.is_error()) {
        return Err(format!("{}: {}", d.code, d.message));
    }
    Ok(format(&text).unwrap_or_else(|_| text.into()))
}

fn plain(d: &Decl) -> Value {
    data::strip_spans(serde_json::to_value(d).expect("declarations serialize"))
}

/// Replace only the declarations that differ. `None` when the shape changed
/// (something was added, removed or reordered) and a full render is needed.
fn patch(text: &str, old: &Document, new: &Document) -> Option<String> {
    let mut edits: Vec<([usize; 2], String)> = Vec::new();
    collect(&old.items, &new.items, &mut edits)?;
    edits.sort_by_key(|(s, _)| std::cmp::Reverse(s[0]));
    let mut units: Vec<u16> = text.encode_utf16().collect();
    for ([from, to], with) in edits {
        units.splice(from..to, with.encode_utf16());
    }
    String::from_utf16(&units).ok()
}

fn collect(old: &[Decl], new: &[Decl], out: &mut Vec<([usize; 2], String)>) -> Option<()> {
    use crate::data::Body::{Req, Spec};
    if old.len() != new.len() {
        return None;
    }
    for (a, b) in old.iter().zip(new) {
        if plain(a) == plain(b) {
            continue;
        }
        match (&a.body, &b.body) {
            (Spec { name: n, items: x }, Spec { name: m, items: y }) if n.v == m.v => {
                collect(x, y, out)?;
            }
            (
                Req {
                    id: i,
                    title: t,
                    per: p,
                    items: x,
                },
                Req {
                    id: j,
                    title: u,
                    per: r,
                    items: y,
                },
            ) if text_of(i) == text_of(j)
                && text_of(t) == text_of(u)
                && p.iter().map(|l| &l.v).eq(r.iter().map(|l| &l.v))
                && x.len() == y.len() =>
            {
                collect(x, y, out)?;
            }
            _ => out.push((a.span?, render::decl(b))),
        }
    }
    Some(())
}

fn text_of(l: &Option<data::Leaf>) -> Option<&str> {
    l.as_ref().map(|l| l.v.as_str())
}

fn eval(root: &Path, rel: &str, expr: &str) -> Res {
    let model = model(root, rel)?;
    let e = parse_expr_str(expr).map_err(|d| first_error(&d))?;
    let v = eval_expr(&e, &EvalCtx::new(&model)).map_err(|e| e.message)?;
    Ok(v.display().into())
}

fn machine<'a>(model: &'a SemanticModel, name: &str) -> Result<&'a MachineDecl, String> {
    model
        .machines
        .iter()
        .map(|(_, m)| m)
        .find(|m| m.name.name == name)
        .ok_or_else(|| format!("no machine `{name}`"))
}

/// Replay `steps` from `init` and list every move available afterwards.
fn trace(root: &Path, req: &Value) -> Res {
    let model = model(root, arg(req, "path")?)?;
    let m = machine(&model, arg(req, "machine")?)?;
    let steps: Vec<String> = req["steps"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|s| s.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    let r = sim::run_guided_trace(m, &model, &steps, 1)?;
    serde_json::to_value(r).map_err(|e| e.to_string())
}

fn simulate(root: &Path, req: &Value) -> Res {
    let model = model(root, arg(req, "path")?)?;
    let m = machine(&model, arg(req, "machine")?)?;
    let opts = sim::SimOptions {
        runs: req["runs"].as_u64().unwrap_or(200).min(5_000) as usize,
        steps: req["steps"].as_u64().unwrap_or(50).min(500) as usize,
        seed: req["seed"].as_u64().unwrap_or(2026),
        ..Default::default()
    };
    let r = sim::simulate_machine(m, &model, &opts).map_err(|e| format!("{e:?}"))?;
    serde_json::to_value(r).map_err(|e| e.to_string())
}

/// The static half of `meta check`, plus how the components really depend on
/// each other. Commands never run in the IDE.
fn check(root: &Path, rel: &str) -> Res {
    let (loaded, gate) = gate(root, rel)?;
    let report = engine::run(
        &gate,
        &Options {
            root: root.to_path_buf(),
            spec_rel: loaded.spec_rel.clone(),
            base: None,
            only: Vec::new(),
            fail_fast: false,
            allow_ruler_changes: true,
            strict: false,
            only_new: false,
            skip_exec: true,
            save_failure: None,
        },
    );
    let rec = reconcile::run(&gate, &loaded.spec_rel, root, 0);
    Ok(json!({
        "passed": report.passed,
        "counts": report.counts,
        "requirements": report.requirements,
        "reconcile": rec,
    }))
}

/// Forward one request to the compiler's own language server.
fn lsp(root: &Path, req: &Value) -> Res {
    let rel = arg(req, "path")?;
    let text = std::fs::read_to_string(inside(root, rel)?).map_err(|e| e.to_string())?;
    let uri = format!("file://{}", root.join(rel).display());
    let mut state = LspState::default();
    state.handle(json!({
        "method": "textDocument/didOpen",
        "params": { "textDocument": { "uri": uri, "version": 1, "text": text } }
    }));
    let mut params = req["params"].clone();
    if !params.is_object() {
        params = json!({});
    }
    params["textDocument"] = json!({ "uri": uri });
    let (out, _) =
        state.handle(json!({ "id": 1, "method": arg(req, "method")?, "params": params }));
    Ok(out
        .into_iter()
        .find_map(|m| m.get("result").cloned())
        .unwrap_or(Value::Null))
}
