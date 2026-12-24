//! Source text to structured data: the compiler's AST, re-expressed as
//! [`crate::data`] with every leaf still pointing at the characters it came from.

use meta_lang::diag::Span;
use meta_lang::syntax::ast::{self, *};
use meta_lang::syntax::lexer::{lex, Token, TokenKind};

use crate::data::{
    Action, Assign, Assume, Bind, Body, Decl, Document, Field, FilesRule, Forbid, Glob, Leaf,
    Local, LockSymbol, Mod, Named, Pos, Property, Rejected, Row, RunOption, Scenario, Step, Verify,
};

/// Converts UTF-8 byte offsets to UTF-16 code unit offsets.
pub struct Utf16 {
    /// `(byte offset after a non-ASCII char, bytes - units so far)`; empty for ASCII text.
    shifts: Vec<(usize, usize)>,
    len: usize,
}

impl Utf16 {
    pub fn new(text: &str) -> Self {
        let mut shifts = Vec::new();
        let mut delta = 0;
        for (i, c) in text.char_indices() {
            let extra = c.len_utf8() - c.len_utf16();
            if extra > 0 {
                delta += extra;
                shifts.push((i + c.len_utf8(), delta));
            }
        }
        Utf16 {
            shifts,
            len: text.len(),
        }
    }

    pub fn at(&self, byte: usize) -> usize {
        let byte = byte.min(self.len);
        let i = self.shifts.partition_point(|(b, _)| *b <= byte);
        byte - if i == 0 { 0 } else { self.shifts[i - 1].1 }
    }

    pub fn span(&self, s: Span) -> Pos {
        [self.at(s.start), self.at(s.end)]
    }
}

pub struct Lift<'a> {
    src: &'a str,
    toks: Vec<Token>,
    pub map: Utf16,
}

pub fn lift(text: &str, file: &File) -> Document {
    let l = Lift {
        src: text,
        toks: lex(text).tokens,
        map: Utf16::new(text),
    };
    Document {
        format: crate::data::FORMAT.into(),
        items: file.items.iter().map(|i| l.item(i)).collect(),
    }
}

impl Lift<'_> {
    fn pos(&self, s: Span) -> Option<Pos> {
        Some(self.map.span(s))
    }

    fn decl(&self, body: Body, span: Span) -> Decl {
        Decl {
            body,
            span: self.pos(span),
        }
    }

    fn id(&self, i: &Ident) -> Leaf {
        Leaf {
            v: i.name.clone(),
            s: self.pos(i.span),
        }
    }

    fn ids(&self, v: &[Ident]) -> Vec<Leaf> {
        v.iter().map(|i| self.id(i)).collect()
    }

    fn text(&self, s: &StrLit) -> Leaf {
        Leaf {
            v: s.value.clone(),
            s: self.pos(s.span),
        }
    }

    fn texts(&self, v: &[StrLit]) -> Vec<Leaf> {
        v.iter().map(|s| self.text(s)).collect()
    }

    fn slice(&self, s: Span) -> Leaf {
        Leaf {
            v: self.src[s.start..s.end].to_string(),
            s: self.pos(s),
        }
    }

    /// Source text of an expression, type or pattern. The compiler's spans
    /// leave out grouping parentheses at either end (`(a or b) and c` starts
    /// at `a`), so grow the span until its brackets balance.
    fn balanced(&self, s: Span) -> Span {
        let first = self.toks.partition_point(|t| t.span.start < s.start);
        let mut last = self.toks.partition_point(|t| t.span.start < s.end);
        let (mut depth, mut missing) = (0i32, 0i32);
        for t in &self.toks[first..last] {
            match t.kind {
                TokenKind::LParen => depth += 1,
                TokenKind::RParen => {
                    depth -= 1;
                    missing = missing.max(-depth);
                }
                _ => {}
            }
        }
        let mut span = s;
        let mut i = first;
        for _ in 0..missing {
            while i > 0 {
                i -= 1;
                if self.toks[i].kind == TokenKind::LParen {
                    break;
                }
            }
            span.start = self.toks[i].span.start;
        }
        for _ in 0..(depth + missing) {
            while last < self.toks.len() && self.toks[last].kind != TokenKind::RParen {
                last += 1;
            }
            if let Some(t) = self.toks.get(last) {
                span.end = t.span.end;
                last += 1;
            }
        }
        span
    }

    fn code(&self, s: Span) -> Leaf {
        self.slice(self.balanced(s))
    }

    fn expr(&self, e: &Expr) -> Leaf {
        self.code(e.span())
    }

    /// Contents of the last `{ ... }` inside `s`.
    fn body(&self, s: Span) -> Leaf {
        let first = self.toks.partition_point(|t| t.span.start < s.start);
        let last = self.toks.partition_point(|t| t.span.start < s.end);
        let toks = &self.toks[first..last];
        let mut depth = 0;
        let mut close = toks.len();
        for (i, t) in toks.iter().enumerate().rev() {
            match t.kind {
                TokenKind::RBrace => {
                    if depth == 0 {
                        close = i;
                    }
                    depth += 1;
                }
                TokenKind::LBrace => {
                    depth -= 1;
                    if depth == 0 {
                        return if i + 1 < close {
                            self.slice(toks[i + 1].span.to(toks[close - 1].span))
                        } else {
                            self.slice(Span::new(t.span.end, t.span.end))
                        };
                    }
                }
                _ => {}
            }
        }
        self.slice(s)
    }

    /// The last token inside `s`, e.g. the `10s` of `timeout 10s`.
    fn last(&self, s: Span) -> Leaf {
        let end = self.toks.partition_point(|t| t.span.start < s.end);
        match end.checked_sub(1).map(|i| self.toks[i].span) {
            Some(t) if t.start >= s.start => self.slice(t),
            _ => self.slice(s),
        }
    }

    fn num<T: ToString>(&self, n: &Option<(T, Span)>) -> Option<Leaf> {
        n.as_ref().map(|(_, s)| self.last(*s))
    }

    fn glob(&self, v: &ast::Value) -> Glob {
        match v {
            ast::Value::Str(s) => Glob::Str(self.text(s)),
            other => Glob::Code {
                code: self.slice(other.span()),
            },
        }
    }

    fn globs(&self, v: &[ast::Value]) -> Vec<Glob> {
        v.iter().map(|g| self.glob(g)).collect()
    }

    fn item(&self, i: &Item) -> Decl {
        match i {
            Item::Include(p, s) => self.decl(Body::Include { path: self.text(p) }, *s),
            Item::Let(l) => self.let_(l),
            Item::Type(t) => self.type_(t),
            Item::Fn(f) => self.fn_(f),
            Item::Law(l) => self.law(l),
            Item::Spec(s) => self.decl(
                Body::Spec {
                    name: Leaf {
                        v: s.name.clone(),
                        s: self.pos(s.name_span),
                    },
                    items: s.items.iter().map(|i| self.spec_item(i)).collect(),
                },
                s.span,
            ),
        }
    }

    fn let_(&self, l: &Let) -> Decl {
        self.decl(
            Body::Let {
                name: self.id(&l.name),
                value: self.slice(l.value.span()),
            },
            l.span,
        )
    }

    fn field(&self, f: &FieldDecl) -> Field {
        Field {
            name: self.id(&f.name),
            ty: self.code(f.ty.span()),
            ephemeral: f.ephemeral,
            span: self.pos(f.span),
        }
    }

    fn params(&self, ps: &[Param]) -> Vec<Field> {
        ps.iter()
            .map(|p| Field {
                name: self.id(&p.name),
                ty: self.code(p.ty.span()),
                ephemeral: false,
                span: self.pos(p.span),
            })
            .collect()
    }

    fn type_(&self, t: &TypeDecl) -> Decl {
        let name = self.id(&t.name);
        let body = match &t.def {
            TypeDef::Enum(v) => Body::Enum {
                name,
                symmetric: t.symmetric,
                variants: self.ids(v),
            },
            TypeDef::Record(f) => Body::Record {
                name,
                fields: f.iter().map(|f| self.field(f)).collect(),
            },
            TypeDef::Alias(ty) => Body::Alias {
                name,
                ty: self.code(ty.span()),
            },
        };
        self.decl(body, t.span)
    }

    fn fn_(&self, f: &FnDecl) -> Decl {
        self.decl(
            Body::Fn {
                name: self.id(&f.name),
                params: self.params(&f.params),
                returns: self.code(f.ret_ty.span()),
                body: self.expr(&f.body),
            },
            f.span,
        )
    }

    fn law(&self, l: &LawDecl) -> Decl {
        self.decl(
            Body::Law {
                name: self.id(&l.name),
                title: l.title.as_ref().map(|t| self.text(t)),
                doc: l.doc.as_ref().map(|t| self.text(t)),
                body: self.expr(&l.body),
            },
            l.span,
        )
    }

    fn spec_item(&self, i: &SpecItem) -> Decl {
        match i {
            SpecItem::Tier(t, s) => self.decl(Body::Tier { value: self.id(t) }, *s),
            SpecItem::ProofExhaustive(s) => self.decl(Body::ProofExhaustive {}, *s),
            SpecItem::Base(b, s) => self.decl(
                Body::Base {
                    git_ref: self.text(b),
                },
                *s,
            ),
            SpecItem::Protect(v, s) => self.decl(
                Body::Protect {
                    globs: self.globs(v),
                },
                *s,
            ),
            SpecItem::Let(l) => self.let_(l),
            SpecItem::Type(t) => self.type_(t),
            SpecItem::Fn(f) => self.fn_(f),
            SpecItem::Law(l) => self.law(l),
            SpecItem::Decision(d) => self.decision(d),
            SpecItem::Machine(m) => self.machine(m),
            SpecItem::Adr(a) => self.adr(a),
            SpecItem::Component(c) => self.component(c),
            SpecItem::Waive(w) => self.decl(
                Body::Waive {
                    target: self.text(&w.target),
                    scope: w.scope.as_ref().map(|g| self.glob(g)),
                    reason: self.text(&w.reason),
                    expires: w.expires.as_ref().map(|e| self.text(e)),
                },
                w.span,
            ),
            SpecItem::Req(r) => self.decl(
                Body::Req {
                    id: r.id.as_ref().map(|i| self.id(i)),
                    title: r.title.as_ref().map(|t| self.text(t)),
                    per: self.ids(&r.per),
                    items: r.items.iter().map(|i| self.req_item(i)).collect(),
                },
                r.span,
            ),
            SpecItem::Check(c) => self.check(c),
        }
    }

    fn req_item(&self, i: &ReqItem) -> Decl {
        match i {
            ReqItem::Doc(d, s) => self.decl(Body::Doc { text: self.text(d) }, *s),
            ReqItem::Trace(v, s) => self.decl(
                Body::Trace {
                    globs: self.globs(v),
                },
                *s,
            ),
            ReqItem::Law(l) => self.law(l),
            ReqItem::Decision(d) => self.decision(d),
            ReqItem::Machine(m) => self.machine(m),
            ReqItem::Check(c) => self.check(c),
        }
    }

    fn mods(&self, m: &[Modifier]) -> Vec<Mod> {
        m.iter()
            .map(|m| match m {
                Modifier::Hint(h, _) => Mod::Hint(self.text(h)),
                Modifier::Advisory(_) => Mod::Advisory(true),
                Modifier::Per(p, _) => Mod::Per(self.ids(p)),
            })
            .collect()
    }

    fn opts(&self, o: &[RunOpt]) -> Vec<RunOption> {
        o.iter()
            .map(|o| match o {
                RunOpt::Cwd(d, _) => RunOption::In(self.text(d)),
                RunOpt::Timeout(_, s) => RunOption::Timeout(self.last(*s)),
                RunOpt::Env(n, v, s) => RunOption::Env(Assign {
                    name: self.id(n),
                    value: self.text(v),
                    span: self.pos(*s),
                }),
                RunOpt::Stdin(t, _) => RunOption::Stdin(self.text(t)),
            })
            .collect()
    }

    fn expects(&self, e: &[ExpectClause]) -> Vec<Leaf> {
        e.iter()
            .flat_map(|c| &c.items)
            .map(|i| self.slice(i.span()))
            .collect()
    }

    fn bind(&self, b: &BindDecl) -> Bind {
        Bind {
            protocol: match b.protocol {
                BindProtocol::Cli => "cli",
                BindProtocol::Json => "json",
            }
            .into(),
            command: self.text(&b.cmd),
            options: self.opts(&b.opts),
            traces: self.num(&b.traces),
            steps: self.num(&b.steps),
            seed: self.num(&b.seed),
            span: self.pos(b.span),
        }
    }

    fn assigns(&self, a: &[(Ident, Expr)]) -> Vec<Assign> {
        a.iter()
            .map(|(n, e)| {
                let whole = n.span.to(self.balanced(e.span()));
                Assign {
                    name: self.id(n),
                    value: self.expr(e),
                    span: self.pos(whole),
                }
            })
            .collect()
    }

    fn decision(&self, d: &DecisionDecl) -> Decl {
        self.decl(
            Body::Decision {
                name: self.id(&d.name),
                params: self.params(&d.params),
                returns: self.code(d.ret_ty.span()),
                doc: d.doc.as_ref().map(|t| self.text(t)),
                policy: d.policy_span.map(|s| self.last(s)),
                out_header: d.out_header.as_ref().map(|i| self.id(i)),
                rows: d
                    .rows
                    .iter()
                    .map(|r| Row {
                        cells: r.pats.iter().map(|p| self.code(p.span())).collect(),
                        output: self.expr(&r.output),
                        span: self.pos(r.span),
                    })
                    .collect(),
                bind: d.bind.as_ref().map(|b| self.bind(b)),
                mods: self.mods(&d.mods),
            },
            d.span,
        )
    }

    fn named(&self, i: &InvariantDecl) -> Named {
        Named {
            name: self.id(&i.name),
            title: i.title.as_ref().map(|t| self.text(t)),
            expr: self.expr(&i.expr),
            span: self.pos(i.span),
        }
    }

    fn action(&self, a: &ActionDecl) -> Action {
        Action {
            name: self.id(&a.name),
            fairness: a.fairness.keyword().trim().into(),
            params: self.params(&a.params),
            weight: self.num(&a.weight),
            costs: a
                .costs
                .iter()
                .map(|(n, v, s)| Assign {
                    name: self.id(n),
                    value: Leaf {
                        v: v.to_string(),
                        s: self.last(*s).s,
                    },
                    span: self.pos(*s),
                })
                .collect(),
            locals: a
                .locals
                .iter()
                .map(|l| Local {
                    name: self.id(&l.name),
                    ty: self.code(l.ty.span()),
                    value: self.expr(&l.init),
                    span: self.pos(l.span),
                })
                .collect(),
            require: a.require.as_ref().map(|e| self.expr(e)),
            steps: a
                .steps
                .iter()
                .map(|s| Step {
                    label: s.label.as_ref().map(|l| self.id(l)),
                    choose: self.assigns(&s.choices),
                    await_: s.await_.as_ref().map(|e| self.expr(e)),
                    assigns: self.assigns(&s.assigns),
                    span: self.pos(s.span),
                })
                .collect(),
            ensure: a.ensure.as_ref().map(|e| self.expr(e)),
            span: self.pos(a.span),
        }
    }

    fn machine(&self, m: &MachineDecl) -> Decl {
        let named = |v: &[InvariantDecl]| v.iter().map(|i| self.named(i)).collect::<Vec<_>>();
        self.decl(
            Body::Machine {
                name: self.id(&m.name),
                doc: m.doc.as_ref().map(|t| self.text(t)),
                state: m.state.iter().map(|f| self.field(f)).collect(),
                init: self.assigns(&m.init),
                terminal: m.terminal.as_ref().map(|e| self.expr(e)),
                invariants: named(&m.invariants),
                reachables: named(&m.reachables),
                transitions: named(&m.transitions),
                properties: m
                    .properties
                    .iter()
                    .map(|p| Property {
                        name: self.id(&p.name),
                        title: p.title.as_ref().map(|t| self.text(t)),
                        assume: p
                            .assumes
                            .iter()
                            .map(|a| Assume {
                                action: self.id(&a.action),
                                fairness: match a.fairness {
                                    Fairness::None => "unfair",
                                    f => f.keyword().trim(),
                                }
                                .into(),
                                span: self.pos(a.span),
                            })
                            .collect(),
                        formula: self.body(p.span),
                        span: self.pos(p.span),
                    })
                    .collect(),
                expects: m
                    .expects
                    .iter()
                    .map(|e| {
                        let mut l = self.slice(e.span);
                        if let Some(rest) = l.v.strip_prefix("expect") {
                            let skip = l.v.len() - rest.trim_start().len();
                            l = self.slice(Span::new(e.span.start + skip, e.span.end));
                        }
                        l
                    })
                    .collect(),
                actions: m.actions.iter().map(|a| self.action(a)).collect(),
                scenarios: m
                    .scenarios
                    .iter()
                    .map(|s| Scenario {
                        name: self.id(&s.name),
                        steps: s
                            .steps
                            .iter()
                            .map(|s| match s {
                                ScenarioStep::Call { span, .. }
                                | ScenarioStep::Reject { span, .. }
                                | ScenarioStep::Expect { span, .. } => self.code(*span),
                            })
                            .collect(),
                        span: self.pos(s.span),
                    })
                    .collect(),
                verify: m.verify_cfg.as_ref().map(|c| Verify {
                    depth: self.num(&c.depth),
                    max_states: self.num(&c.max_states),
                    deadlocks: self.num(&c.deadlocks),
                    reachability: self.num(&c.reachability),
                    threads: self.num(&c.threads),
                    crashes: self.num(&c.crashes),
                    span: self.pos(c.span),
                }),
                bind: m.bind.as_ref().map(|b| self.bind(b)),
                mods: self.mods(&m.mods),
            },
            m.span,
        )
    }

    fn adr(&self, a: &AdrDecl) -> Decl {
        let t = |s: &Option<StrLit>| s.as_ref().map(|t| self.text(t));
        self.decl(
            Body::Adr {
                id: self.id(&a.id),
                title: self.text(&a.title),
                statement: t(&a.statement),
                rationale: t(&a.rationale),
                rejected: a
                    .rejected
                    .iter()
                    .map(|(slug, why, s)| Rejected {
                        slug: self.id(slug),
                        reason: self.text(why),
                        span: self.pos(*s),
                    })
                    .collect(),
                governs: self.ids(&a.governs),
                status: a.status.as_ref().map(|s| self.id(s)),
            },
            a.span,
        )
    }

    fn component(&self, c: &ComponentDecl) -> Decl {
        self.decl(
            Body::Component {
                id: self.id(&c.id),
                title: c.title.as_ref().map(|t| self.text(t)),
                doc: c.doc.as_ref().map(|t| self.text(t)),
                parent: c.parent.as_ref().map(|p| self.id(p)),
                external: c.external,
                internal: c.internal,
                owns: self.globs(&c.owns),
                packages: self.globs(&c.packages),
                uses: self.ids(&c.uses),
                forbids: c
                    .forbids
                    .iter()
                    .map(|f| Forbid {
                        targets: self.ids(&f.targets),
                        per: self.ids(&f.per),
                        reason: f.reason.as_ref().map(|r| self.text(r)),
                        span: self.pos(f.span),
                    })
                    .collect(),
                lock_symbols: c
                    .lock_symbols
                    .iter()
                    .map(|l| LockSymbol {
                        symbol: self.text(&l.symbol),
                        file: l.file.as_ref().map(|f| self.glob(f)),
                        span: self.pos(l.span),
                    })
                    .collect(),
                lock_labels: self.texts(&c.lock_labels),
                verified_by: self.globs(&c.verified_by),
            },
            c.span,
        )
    }

    fn check(&self, c: &Check) -> Decl {
        let mods = self.mods(&c.mods);
        let body = match &c.kind {
            CheckKind::FileExists { path } | CheckKind::FileAbsent { path } => Body::File {
                path: self.glob(path),
                exists: matches!(c.kind, CheckKind::FileExists { .. }),
                mods,
            },
            CheckKind::Files { sel, assert } => Body::Files {
                include: self.globs(&sel.include),
                except: self.globs(&sel.except),
                must: match assert {
                    FilesAssert::Contain(v) => FilesRule::Contain(self.glob(v)),
                    FilesAssert::NotContain(v) => FilesRule::NotContain(self.glob(v)),
                    FilesAssert::MaxLines(_, s) => FilesRule::MaxLines(self.slice(*s)),
                    FilesAssert::NotImport(v) => FilesRule::NotImport(self.globs(v)),
                    FilesAssert::AcyclicImports => FilesRule::AcyclicImports(true),
                    FilesAssert::Indexed(v) => FilesRule::Indexed(v.as_ref().map(|v| self.glob(v))),
                },
                mods,
            },
            CheckKind::AddedLines { sel, pattern } => Body::AddedLines {
                include: self.globs(&sel.include),
                except: self.globs(&sel.except),
                must_not_contain: self.glob(pattern),
                mods,
            },
            CheckKind::Layers { layers } => Body::Layers {
                layers: self.globs(layers),
                mods,
            },
            CheckKind::Json { path, rules } => Body::Json {
                path: self.glob(path),
                rules: rules.iter().map(|r| self.slice(r.span)).collect(),
                mods,
            },
            CheckKind::JsonContract(j) => Body::JsonContract {
                path: self.glob(&j.path),
                at: j.pointer.as_ref().map(|p| self.text(p)),
                each: j.each,
                binding: self.id(&j.binding),
                ty: self.code(j.ty.span()),
                ensures: j.ensures.iter().map(|e| self.expr(e)).collect(),
                mods,
            },
            CheckKind::Each { template, requires } => Body::Each {
                template: self.text(template),
                requires: self.texts(requires),
                mods,
            },
            CheckKind::LockSymbol { symbol, file } => Body::LockSymbol {
                symbol: self.text(symbol),
                file: file.as_ref().map(|f| self.glob(f)),
                mods,
            },
            CheckKind::LockLabel { tag } => Body::LockLabel {
                label: self.text(tag),
                mods,
            },
            CheckKind::Run(r) => Body::Run {
                command: self.text(&r.cmd),
                options: self.opts(&r.opts),
                expect: self.expects(&r.expects),
                mods,
            },
            CheckKind::Cases {
                cmd,
                opts,
                table,
                expects,
            } => Body::Cases {
                command: self.text(cmd),
                options: self.opts(opts),
                header: self.ids(&table.header),
                rows: table
                    .rows
                    .iter()
                    .map(|r| r.cells.iter().map(|c| self.slice(c.span())).collect())
                    .collect(),
                expect: self.expects(expects),
                mods,
            },
            CheckKind::Forall(f) => {
                let run = f.run.as_ref();
                Body::Forall {
                    bindings: f.bindings.iter().map(|b| self.slice(b.span)).collect(),
                    runs: self.num(&f.runs),
                    seed: self.num(&f.seed),
                    command: run.map(|r| self.text(&r.cmd)).unwrap_or_default(),
                    options: run.map(|r| self.opts(&r.opts)).unwrap_or_default(),
                    expect: run.map(|r| self.expects(&r.expects)).unwrap_or_default(),
                    mods,
                }
            }
        };
        self.decl(body, c.span)
    }
}
