//! Structured data to source text. The output is valid `.meta`; `meta fmt`
//! then gives it canonical layout.

use std::fmt::Write;

use crate::data::{
    Action, Assign, Bind, Body, Decl, Document, Field, FilesRule, Glob, Leaf, Mod, Named, RunOption,
};

/// A string literal that decodes to exactly `s`.
pub fn quote(s: &str) -> String {
    let lines: Vec<&str> = s.split('\n').collect();
    let block = lines.len() > 1
        && !s.contains("\"\"\"")
        && !s.contains('\r')
        && !s.ends_with('"')
        && !lines[0].trim().is_empty()
        && !lines[lines.len() - 1].trim().is_empty()
        && lines
            .iter()
            .any(|l| !l.is_empty() && !l.starts_with([' ', '\t']))
        && lines.iter().all(|l| l.is_empty() || !l.trim().is_empty());
    if block {
        return format!("\"\"\"\n{s}\n\"\"\"");
    }
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            '\r' => out.push_str("\\r"),
            '\0' => out.push_str("\\0"),
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn q(l: &Leaf) -> String {
    quote(&l.v)
}

fn glob(g: &Glob) -> String {
    match g {
        Glob::Str(s) => q(s),
        Glob::Code { code } => code.v.clone(),
    }
}

fn globs(g: &[Glob]) -> String {
    g.iter().map(glob).collect::<Vec<_>>().join(", ")
}

fn list(l: &[Leaf]) -> String {
    l.iter()
        .map(|l| l.v.as_str())
        .collect::<Vec<_>>()
        .join(", ")
}

fn opt_title(t: &Option<Leaf>) -> String {
    t.as_ref().map(|t| format!(" {}", q(t))).unwrap_or_default()
}

fn params(p: &[Field]) -> String {
    p.iter()
        .map(|p| format!("{}: {}", p.name.v, p.ty.v))
        .collect::<Vec<_>>()
        .join(", ")
}

fn options(o: &[RunOption]) -> String {
    o.iter()
        .map(|o| match o {
            RunOption::In(d) => format!(" in {}", q(d)),
            RunOption::Timeout(t) => format!(" timeout {}", t.v),
            RunOption::Env(a) => format!(" env {} = {}", a.name.v, q(&a.value)),
            RunOption::Stdin(t) => format!(" stdin {}", q(t)),
        })
        .collect()
}

fn expects(e: &[Leaf]) -> String {
    if e.is_empty() {
        String::new()
    } else {
        format!("\n  expect {{\n{}  }}", lines(e, "    "))
    }
}

fn lines(l: &[Leaf], pad: &str) -> String {
    l.iter().map(|l| format!("{pad}{}\n", l.v)).collect()
}

fn mods(m: &[Mod]) -> String {
    m.iter()
        .map(|m| match m {
            Mod::Hint(h) => format!("\n  hint {}", q(h)),
            Mod::Advisory(true) => "\n  advisory".into(),
            Mod::Advisory(false) => String::new(),
            Mod::Per(p) => format!("\n  per {}", list(p)),
        })
        .collect()
}

fn bind(b: &Option<Bind>) -> String {
    let Some(b) = b else {
        return String::new();
    };
    let mut out = format!(
        "bind {} {}{}",
        b.protocol,
        q(&b.command),
        options(&b.options)
    );
    let cfg: String = [
        ("traces", &b.traces),
        ("steps", &b.steps),
        ("seed", &b.seed),
    ]
    .iter()
    .filter_map(|(k, v)| v.as_ref().map(|v| format!("  {k} {}\n", v.v)))
    .collect();
    if !cfg.is_empty() {
        let _ = write!(out, " {{\n{cfg}}}");
    }
    out.push('\n');
    out
}

fn assigns(a: &[Assign], sep: &str) -> String {
    a.iter()
        .map(|a| format!("{}{sep}{}", a.name.v, a.value.v))
        .collect::<Vec<_>>()
        .join("\n")
}

fn fields(f: &[Field]) -> String {
    f.iter()
        .map(|f| {
            let eph = if f.ephemeral { "ephemeral " } else { "" };
            format!("  {eph}{}: {},\n", f.name.v, f.ty.v)
        })
        .collect()
}

fn named(kw: &str, n: &[Named]) -> String {
    n.iter()
        .map(|n| {
            format!(
                "{kw} {}{} {{\n{}\n}}\n",
                n.name.v,
                opt_title(&n.title),
                n.expr.v
            )
        })
        .collect()
}

pub fn action(a: &Action) -> String {
    let mut out = String::new();
    if !a.fairness.is_empty() {
        let _ = write!(out, "{} ", a.fairness);
    }
    let _ = write!(out, "action {}({})", a.name.v, params(&a.params));
    if let Some(w) = &a.weight {
        let _ = write!(out, " weight {}", w.v);
    }
    if !a.costs.is_empty() {
        let c: Vec<_> = a
            .costs
            .iter()
            .map(|c| format!("{} = {}", c.name.v, c.value.v))
            .collect();
        let _ = write!(out, " cost {}", c.join(", "));
    }
    out.push_str(" {\n");
    for l in &a.locals {
        let _ = writeln!(out, "var {}: {} = {}", l.name.v, l.ty.v, l.value.v);
    }
    if let Some(r) = &a.require {
        let _ = writeln!(out, "require {}", r.v);
    }
    for s in &a.steps {
        let label = s
            .label
            .as_ref()
            .map(|l| format!(" {}", l.v))
            .unwrap_or_default();
        let _ = writeln!(out, "step{label} {{");
        for c in &s.choose {
            let _ = writeln!(out, "choose {} in {}", c.name.v, c.value.v);
        }
        if let Some(w) = &s.await_ {
            let _ = writeln!(out, "await {}", w.v);
        }
        let _ = writeln!(out, "{}\n}}", assigns(&s.assigns, " = "));
    }
    if let Some(e) = &a.ensure {
        let _ = writeln!(out, "ensure {}", e.v);
    }
    out.push_str("}\n");
    out
}

pub fn decl(d: &Decl) -> String {
    let mut out = String::new();
    match &d.body {
        Body::Include { path } => out = format!("include {}", q(path)),
        Body::Let { name, value } => out = format!("let {} = {}", name.v, value.v),
        Body::Enum {
            name,
            symmetric,
            variants,
        } => {
            let sym = if *symmetric { "symmetric " } else { "" };
            let v: Vec<_> = variants.iter().map(|v| v.v.as_str()).collect();
            // A leading `|` keeps a single variant an enum rather than an alias.
            let lead = if v.len() == 1 { "| " } else { "" };
            out = format!("{sym}type {} = {lead}{}", name.v, v.join(" | "));
        }
        Body::Record { name, fields: f } => {
            out = format!("type {} {{\n{}}}", name.v, fields(f));
        }
        Body::Alias { name, ty } => out = format!("type {} = {}", name.v, ty.v),
        Body::Fn {
            name,
            params: p,
            returns,
            body,
        } => {
            out = format!(
                "fn {}({}) -> {} =\n  {}",
                name.v,
                params(p),
                returns.v,
                body.v
            );
        }
        Body::Law {
            name,
            title,
            doc,
            body,
        } => {
            let _ = writeln!(out, "law {}{} {{", name.v, opt_title(title));
            if let Some(d) = doc {
                let _ = writeln!(out, "doc {}", q(d));
            }
            let _ = write!(out, "{}\n}}", body.v);
        }
        Body::Spec { name, items } => {
            let plain = !name.v.is_empty()
                && !name.v.starts_with(|c: char| c.is_ascii_digit() || c == '-')
                && name
                    .v
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
            let n = if plain { name.v.clone() } else { q(name) };
            let _ = write!(out, "spec {n} {{\n{}}}", block(items));
        }
        Body::Tier { value } => out = format!("tier {}", value.v),
        Body::ProofExhaustive {} => out.push_str("proof exhaustive"),
        Body::Base { git_ref } => out = format!("base {}", q(git_ref)),
        Body::Protect { globs: g } => out = format!("protect {}", globs(g)),
        Body::Decision {
            name,
            params: p,
            returns,
            doc,
            policy,
            out_header,
            rows,
            bind: b,
            mods: m,
        } => {
            let _ = writeln!(
                out,
                "decision {}({}) -> {} {{",
                name.v,
                params(p),
                returns.v
            );
            if let Some(d) = doc {
                let _ = writeln!(out, "doc {}", q(d));
            }
            if let Some(p) = policy {
                let _ = writeln!(out, "policy {}", p.v);
            }
            for p in p {
                let _ = write!(out, "| {} ", p.name.v);
            }
            let head = out_header
                .as_ref()
                .map_or(name.v.as_str(), |h| h.v.as_str());
            let _ = writeln!(out, "| -> | {head} |");
            for r in rows {
                for c in &r.cells {
                    let _ = write!(out, "| {} ", one_line(&c.v));
                }
                let _ = writeln!(out, "| -> | {} |", one_line(&r.output.v));
            }
            let _ = write!(out, "{}}}{}", bind(b), mods(m));
        }
        Body::Machine {
            name,
            doc,
            state,
            init,
            terminal,
            invariants,
            properties,
            reachables,
            transitions,
            expects: ex,
            actions,
            scenarios,
            verify,
            bind: b,
            mods: m,
        } => {
            let _ = writeln!(out, "machine {} {{", name.v);
            if let Some(d) = doc {
                let _ = writeln!(out, "doc {}", q(d));
            }
            let _ = writeln!(out, "state {{\n{}}}\n", fields(state));
            let i: String = init
                .iter()
                .map(|a| format!("  {}: {},\n", a.name.v, a.value.v))
                .collect();
            let _ = writeln!(out, "init {{\n{i}}}\n");
            if let Some(t) = terminal {
                let _ = writeln!(out, "terminal {{\n{}\n}}\n", t.v);
            }
            out.push_str(&named("invariant", invariants));
            out.push_str(&named("transition", transitions));
            for p in properties {
                let assume = if p.assume.is_empty() {
                    String::new()
                } else {
                    let a: Vec<_> = p
                        .assume
                        .iter()
                        .map(|a| format!("{} {}", a.fairness, a.action.v))
                        .collect();
                    format!(" assume {{ {} }}", a.join(", "))
                };
                let _ = writeln!(
                    out,
                    "property {}{}{assume} {{\n{}\n}}",
                    p.name.v,
                    opt_title(&p.title),
                    p.formula.v
                );
            }
            out.push_str(&named("reachable", reachables));
            for e in ex {
                let _ = writeln!(out, "expect {}", e.v);
            }
            for a in actions {
                let _ = write!(out, "\n{}", action(a));
            }
            for s in scenarios {
                let _ = write!(
                    out,
                    "\nscenario {} {{\n{}}}\n",
                    s.name.v,
                    lines(&s.steps, "  ")
                );
            }
            if let Some(v) = verify {
                out.push_str("\nverify {\n");
                for (k, x) in [
                    ("depth", &v.depth),
                    ("max_states", &v.max_states),
                    ("deadlocks", &v.deadlocks),
                    ("reachability", &v.reachability),
                    ("threads", &v.threads),
                    ("crashes", &v.crashes),
                ] {
                    if let Some(x) = x {
                        let _ = writeln!(out, "  {k} {}", x.v);
                    }
                }
                out.push_str("}\n");
            }
            let _ = write!(out, "\n{}}}{}", bind(b), mods(m));
        }
        Body::Adr {
            id,
            title,
            statement,
            rationale,
            rejected,
            governs,
            status,
        } => {
            let _ = writeln!(out, "adr {} {} {{", id.v, q(title));
            if let Some(s) = statement {
                let _ = writeln!(out, "statement {}", q(s));
            }
            if let Some(s) = rationale {
                let _ = writeln!(out, "rationale {}", q(s));
            }
            for r in rejected {
                let _ = writeln!(out, "reject {} {}", r.slug.v, q(&r.reason));
            }
            if !governs.is_empty() {
                let _ = writeln!(out, "governs {}", list(governs));
            }
            if let Some(s) = status {
                let _ = writeln!(out, "status {}", s.v);
            }
            out.push('}');
        }
        Body::Component {
            id,
            title,
            doc,
            parent,
            external,
            internal,
            owns,
            packages,
            uses,
            forbids,
            lock_symbols,
            lock_labels,
            verified_by,
        } => {
            let _ = writeln!(out, "component {}{} {{", id.v, opt_title(title));
            if let Some(d) = doc {
                let _ = writeln!(out, "doc {}", q(d));
            }
            if let Some(p) = parent {
                let _ = writeln!(out, "parent {}", p.v);
            }
            if *external {
                out.push_str("external\n");
            }
            if *internal {
                out.push_str("internal\n");
            }
            if !owns.is_empty() {
                let _ = writeln!(out, "owns {}", globs(owns));
            }
            if !packages.is_empty() {
                let _ = writeln!(out, "packages {}", globs(packages));
            }
            if !uses.is_empty() {
                let _ = writeln!(out, "uses {}", list(uses));
            }
            for f in forbids {
                let _ = write!(out, "forbids {}", list(&f.targets));
                if !f.per.is_empty() {
                    let _ = write!(out, " per {}", list(&f.per));
                }
                if let Some(r) = &f.reason {
                    let _ = write!(out, " reason {}", q(r));
                }
                out.push('\n');
            }
            for l in lock_symbols {
                let _ = write!(out, "lock symbol {}", q(&l.symbol));
                if let Some(f) = &l.file {
                    let _ = write!(out, " in {}", glob(f));
                }
                out.push('\n');
            }
            for l in lock_labels {
                let _ = writeln!(out, "lock label {}", q(l));
            }
            if !verified_by.is_empty() {
                let _ = writeln!(out, "verified_by {}", globs(verified_by));
            }
            out.push('}');
        }
        Body::Waive {
            target,
            scope,
            reason,
            expires,
        } => {
            let _ = write!(out, "waive {}", q(target));
            if let Some(s) = scope {
                let _ = write!(out, " in {}", glob(s));
            }
            let _ = writeln!(out, " {{\nreason {}", q(reason));
            if let Some(e) = expires {
                let _ = writeln!(out, "expires {}", q(e));
            }
            out.push('}');
        }
        Body::Req {
            id,
            title,
            per,
            items,
        } => {
            out.push_str("req");
            if let Some(i) = id {
                let _ = write!(out, " {}", i.v);
            }
            out.push_str(&opt_title(title));
            if !per.is_empty() {
                let _ = write!(out, " per {}", list(per));
            }
            let _ = write!(out, " {{\n{}}}", block(items));
        }
        Body::Doc { text } => out = format!("doc {}", q(text)),
        Body::Trace { globs: g } => out = format!("trace {}", globs(g)),
        Body::File {
            path,
            exists,
            mods: m,
        } => {
            let s = if *exists { "exists" } else { "absent" };
            out = format!("file {} {s}{}", glob(path), mods(m));
        }
        Body::Files {
            include,
            except,
            must,
            mods: m,
        } => {
            out = format!("files {}", selection(include, except));
            out.push_str(" must ");
            out.push_str(&match must {
                FilesRule::Contain(g) => format!("contain {}", glob(g)),
                FilesRule::NotContain(g) => format!("not contain {}", glob(g)),
                FilesRule::MaxLines(n) => format!("have at most {} lines", n.v),
                FilesRule::NotImport(g) => format!("not import {}", globs(g)),
                FilesRule::AcyclicImports(_) => "have acyclic imports".into(),
                FilesRule::Indexed(None) => "be indexed".into(),
                FilesRule::Indexed(Some(g)) => format!("be indexed in {}", glob(g)),
            });
            out.push_str(&mods(m));
        }
        Body::AddedLines {
            include,
            except,
            must_not_contain,
            mods: m,
        } => {
            out = format!(
                "added lines in {} must not contain {}{}",
                selection(include, except),
                glob(must_not_contain),
                mods(m)
            );
        }
        Body::Layers { layers, mods: m } => {
            out = format!("layers [{}]{}", globs(layers), mods(m));
        }
        Body::Json {
            path,
            rules,
            mods: m,
        } => {
            out = format!(
                "json {} {{\n{}}}{}",
                glob(path),
                lines(rules, "  "),
                mods(m)
            );
        }
        Body::JsonContract {
            path,
            at,
            each,
            binding,
            ty,
            ensures,
            mods: m,
        } => {
            let _ = write!(out, "json {}", glob(path));
            if let Some(a) = at {
                let _ = write!(out, " at {}", q(a));
            }
            let kw = if *each { "each" } else { "as" };
            let _ = writeln!(out, " {kw} {}: {} {{", binding.v, ty.v);
            for e in ensures {
                let _ = writeln!(out, "  ensure {}", e.v);
            }
            let _ = write!(out, "}}{}", mods(m));
        }
        Body::Each {
            template,
            requires,
            mods: m,
        } => {
            let r: Vec<_> = requires.iter().map(q).collect();
            out = format!("each {} requires {}{}", q(template), r.join(", "), mods(m));
        }
        Body::LockSymbol {
            symbol,
            file,
            mods: m,
        } => {
            let _ = write!(out, "lock symbol {}", q(symbol));
            if let Some(f) = file {
                let _ = write!(out, " in {}", glob(f));
            }
            out.push_str(&mods(m));
        }
        Body::LockLabel { label, mods: m } => {
            out = format!("lock label {}{}", q(label), mods(m));
        }
        Body::Run {
            command,
            options: o,
            expect,
            mods: m,
        } => {
            out = format!(
                "run {}{}{}{}",
                q(command),
                options(o),
                expects(expect),
                mods(m)
            );
        }
        Body::Cases {
            command,
            options: o,
            header,
            rows,
            expect,
            mods: m,
        } => {
            let _ = writeln!(out, "cases {}{} {{", q(command), options(o));
            for row in std::iter::once(header).chain(rows) {
                out.push('|');
                for c in row {
                    let _ = write!(out, " {} |", one_line(&c.v));
                }
                out.push('\n');
            }
            let _ = write!(out, "}}{}{}", expects(expect), mods(m));
        }
        Body::Forall {
            bindings,
            runs,
            seed,
            command,
            options: o,
            expect,
            mods: m,
        } => {
            let _ = writeln!(out, "forall {} {{", list(bindings));
            for (k, v) in [("runs", runs), ("seed", seed)] {
                if let Some(v) = v {
                    let _ = writeln!(out, "{k} {}", v.v);
                }
            }
            let _ = write!(
                out,
                "run {}{}{}\n}}{}",
                q(command),
                options(o),
                expects(expect),
                mods(m)
            );
        }
    }
    out
}

/// Table rows are one line each, so a cell cannot contain a newline.
fn one_line(s: &str) -> String {
    s.replace(['\n', '\r'], " ")
}

fn selection(include: &[Glob], except: &[Glob]) -> String {
    let mut out = globs(include);
    if !except.is_empty() {
        let _ = write!(out, " except {}", globs(except));
    }
    out
}

fn block(items: &[Decl]) -> String {
    items.iter().map(|d| decl(d) + "\n\n").collect()
}

pub fn document(d: &Document) -> String {
    d.items.iter().map(|d| decl(d) + "\n\n").collect()
}
