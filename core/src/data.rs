//! `meta-spec/v1`: every meta-lang construct as plain structured data.
//!
//! One set of types serves two readers. The IDE needs to know *where* each
//! value lives in the source, so leaves lifted from a file carry a span and
//! serialize as `{"v": .., "s": [from, to]}`. Tools and language models want
//! plain data, so [`strip_spans`] turns the same tree into ordinary JSON, and
//! leaves deserialize from bare strings.
//!
//! Leaves holding expressions, types, patterns and formulas are meta-lang
//! source text. Leaves holding prose (titles, docs, commands) are decoded
//! strings; [`crate::render`] quotes them again.

use std::borrow::Cow;

use schemars::{JsonSchema, Schema, SchemaGenerator};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::Value;

/// UTF-16 offsets into the source, ready for a JavaScript editor.
pub type Pos = [usize; 2];

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Leaf {
    pub v: String,
    pub s: Option<Pos>,
}

impl From<&str> for Leaf {
    fn from(v: &str) -> Self {
        Leaf {
            v: v.into(),
            s: None,
        }
    }
}

impl Serialize for Leaf {
    fn serialize<S: Serializer>(&self, ser: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct Located<'a> {
            v: &'a str,
            s: Pos,
        }
        match self.s {
            Some(s) => Located { v: &self.v, s }.serialize(ser),
            None => self.v.serialize(ser),
        }
    }
}

impl<'de> Deserialize<'de> for Leaf {
    fn deserialize<D: Deserializer<'de>>(de: D) -> Result<Self, D::Error> {
        // Numbers and booleans are accepted because models often emit
        // `"value": 0` where the schema asks for the expression `"0"`.
        match Value::deserialize(de)? {
            Value::String(v) => Ok(Leaf { v, s: None }),
            Value::Number(n) => Ok(Leaf {
                v: n.to_string(),
                s: None,
            }),
            Value::Bool(b) => Ok(Leaf {
                v: b.to_string(),
                s: None,
            }),
            Value::Object(mut o) => match o.remove("v") {
                Some(Value::String(v)) => Ok(Leaf { v, s: None }),
                _ => Err(serde::de::Error::custom("expected a string")),
            },
            other => Err(serde::de::Error::custom(format!(
                "expected a string, found {other}"
            ))),
        }
    }
}

impl JsonSchema for Leaf {
    fn schema_name() -> Cow<'static, str> {
        "Text".into()
    }
    fn json_schema(g: &mut SchemaGenerator) -> Schema {
        String::json_schema(g)
    }
    fn inline_schema() -> bool {
        true
    }
}

/// A glob, pattern or path: a plain JSON string is a string literal, and
/// `{"code": "..."}` is meta-lang source (a `/regex/`, a `let` name, a list).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(untagged)]
pub enum Glob {
    Code { code: Leaf },
    Str(Leaf),
}

macro_rules! node {
    ($(#[$m:meta])* $name:ident { $($(#[$fm:meta])* $f:ident : $t:ty),* $(,)? }) => {
        $(#[$m])*
        #[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        pub struct $name {
            $($(#[$fm])* pub $f: $t,)*
            #[serde(default, skip_serializing_if = "Option::is_none")]
            #[schemars(skip)]
            pub span: Option<Pos>,
        }
    };
}

fn no(b: &bool) -> bool {
    !*b
}

node!(
    /// `name: Type`, optionally `ephemeral` (lost when a node crashes).
    Field {
        name: Leaf,
        #[serde(rename = "type")]
        ty: Leaf,
        #[serde(default, skip_serializing_if = "no")]
        ephemeral: bool,
    }
);
node!(
    /// `name = value` (or `name: value` inside `init`).
    Assign {
        name: Leaf,
        value: Leaf
    }
);
node!(
    /// One row of a decision table: a pattern per parameter, then the output expression.
    Row { cells: Vec<Leaf>, output: Leaf }
);
node!(
    /// Conformance binding to a real implementation.
    Bind {
        /// `json` or `cli`
        protocol: String,
        command: Leaf,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        options: Vec<RunOption>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        traces: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        steps: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        seed: Option<Leaf>,
    }
);
node!(
    /// A named state predicate: invariant, transition rule or reachable goal.
    Named {
        name: Leaf,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<Leaf>,
        expr: Leaf,
    }
);
node!(
    /// A fairness override inside `assume { ... }`.
    Assume {
        action: Leaf,
        /// `fair`, `strong fair` or `fault`
        fairness: String,
    }
);
node!(
    /// A temporal property over infinite behaviours.
    Property {
        name: Leaf,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        assume: Vec<Assume>,
        /// e.g. `status == Funded leads_to status == Released`
        formula: Leaf,
    }
);
node!(
    /// One atomic step. Several steps make the action a thread that others can interleave with.
    Step {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        choose: Vec<Assign>,
        #[serde(default, rename = "await", skip_serializing_if = "Option::is_none")]
        await_: Option<Leaf>,
        #[serde(default)]
        assigns: Vec<Assign>,
    }
);
node!(
    /// A thread-local variable of a multi-step action.
    Local {
        name: Leaf,
        #[serde(rename = "type")]
        ty: Leaf,
        value: Leaf,
    }
);
node!(
    /// A transition of a state machine.
    Action {
        name: Leaf,
        /// empty, `fair`, `strong fair` or `fault`
        #[serde(default, skip_serializing_if = "String::is_empty")]
        fairness: String,
        #[serde(default)]
        params: Vec<Field>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        weight: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        costs: Vec<Assign>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        locals: Vec<Local>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        require: Option<Leaf>,
        #[serde(default)]
        steps: Vec<Step>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ensure: Option<Leaf>,
    }
);
node!(
    /// A named regression scenario; each step is `call a()`, `reject a()` or `expect p`.
    Scenario { name: Leaf, steps: Vec<Leaf> }
);
node!(
    /// Search limits.
    Verify {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        depth: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        max_states: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        deadlocks: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reachability: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        threads: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        crashes: Option<Leaf>,
    }
);
node!(
    /// An alternative that was considered and turned down.
    Rejected {
        slug: Leaf,
        reason: Leaf
    }
);
node!(
    /// `forbids a, b per ADR reason "..."`
    Forbid {
        targets: Vec<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        per: Vec<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<Leaf>,
    }
);
node!(
    /// Pins a declaration's signature in `meta.lock`.
    LockSymbol {
        symbol: Leaf,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        file: Option<Glob>,
    }
);

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum RunOption {
    /// Working directory
    In(Leaf),
    /// e.g. `30s`
    Timeout(Leaf),
    Env(Assign),
    Stdin(Leaf),
}

/// Trailing check modifiers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum Mod {
    Hint(Leaf),
    Advisory(bool),
    Per(Vec<Leaf>),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum FilesRule {
    Contain(Glob),
    NotContain(Glob),
    MaxLines(Leaf),
    NotImport(Vec<Glob>),
    AcyclicImports(bool),
    /// Path of the index; empty for the default `meta.index`.
    Indexed(Option<Glob>),
}

/// One declaration.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct Decl {
    #[serde(flatten)]
    pub body: Body,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(skip)]
    pub span: Option<Pos>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
// A document holds dozens of these, not millions; boxing would only add noise.
#[allow(clippy::large_enum_variant)]
pub enum Body {
    Include {
        path: Leaf,
    },
    /// A named string, regex or list. `value` is source text.
    Let {
        name: Leaf,
        value: Leaf,
    },
    Enum {
        name: Leaf,
        #[serde(default, skip_serializing_if = "no")]
        symmetric: bool,
        variants: Vec<Leaf>,
    },
    Record {
        name: Leaf,
        fields: Vec<Field>,
    },
    /// `type Cents = Int where self >= 0`
    Alias {
        name: Leaf,
        #[serde(rename = "type")]
        ty: Leaf,
    },
    Fn {
        name: Leaf,
        params: Vec<Field>,
        returns: Leaf,
        body: Leaf,
    },
    Law {
        name: Leaf,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        doc: Option<Leaf>,
        body: Leaf,
    },
    /// The one `spec` block of a file.
    Spec {
        name: Leaf,
        items: Vec<Decl>,
    },
    /// `prototype`, `standard` or `critical`
    Tier {
        value: Leaf,
    },
    ProofExhaustive {},
    Base {
        #[serde(rename = "ref")]
        git_ref: Leaf,
    },
    Protect {
        globs: Vec<Glob>,
    },
    Decision {
        name: Leaf,
        params: Vec<Field>,
        returns: Leaf,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        doc: Option<Leaf>,
        /// `disjoint` (default) or `first_match`
        #[serde(default, skip_serializing_if = "Option::is_none")]
        policy: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        out_header: Option<Leaf>,
        rows: Vec<Row>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bind: Option<Bind>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        mods: Vec<Mod>,
    },
    Machine {
        name: Leaf,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        doc: Option<Leaf>,
        state: Vec<Field>,
        init: Vec<Assign>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        terminal: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        invariants: Vec<Named>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        properties: Vec<Property>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        reachables: Vec<Named>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        transitions: Vec<Named>,
        /// e.g. `prob(status == Done) >= 99%`
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        expects: Vec<Leaf>,
        actions: Vec<Action>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        scenarios: Vec<Scenario>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        verify: Option<Verify>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bind: Option<Bind>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        mods: Vec<Mod>,
    },
    /// An architectural decision record.
    Adr {
        id: Leaf,
        title: Leaf,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        statement: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rationale: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        rejected: Vec<Rejected>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        governs: Vec<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        status: Option<Leaf>,
    },
    Component {
        id: Leaf,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        doc: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        parent: Option<Leaf>,
        #[serde(default, skip_serializing_if = "no")]
        external: bool,
        #[serde(default, skip_serializing_if = "no")]
        internal: bool,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        owns: Vec<Glob>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        packages: Vec<Glob>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        uses: Vec<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        forbids: Vec<Forbid>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        lock_symbols: Vec<LockSymbol>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        lock_labels: Vec<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        verified_by: Vec<Glob>,
    },
    Waive {
        target: Leaf,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        scope: Option<Glob>,
        reason: Leaf,
        /// `YYYY-MM-DD`
        #[serde(default, skip_serializing_if = "Option::is_none")]
        expires: Option<Leaf>,
    },
    Req {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        per: Vec<Leaf>,
        items: Vec<Decl>,
    },
    Doc {
        text: Leaf,
    },
    Trace {
        globs: Vec<Glob>,
    },
    File {
        path: Glob,
        exists: bool,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        mods: Vec<Mod>,
    },
    Files {
        include: Vec<Glob>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        except: Vec<Glob>,
        must: FilesRule,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        mods: Vec<Mod>,
    },
    AddedLines {
        include: Vec<Glob>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        except: Vec<Glob>,
        must_not_contain: Glob,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        mods: Vec<Mod>,
    },
    Layers {
        layers: Vec<Glob>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        mods: Vec<Mod>,
    },
    /// Rules are source text such as `".private" == true`.
    Json {
        path: Glob,
        rules: Vec<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        mods: Vec<Mod>,
    },
    JsonContract {
        path: Glob,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        at: Option<Leaf>,
        #[serde(default, skip_serializing_if = "no")]
        each: bool,
        binding: Leaf,
        #[serde(rename = "type")]
        ty: Leaf,
        #[serde(default)]
        ensures: Vec<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        mods: Vec<Mod>,
    },
    Each {
        template: Leaf,
        requires: Vec<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        mods: Vec<Mod>,
    },
    LockSymbol {
        symbol: Leaf,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        file: Option<Glob>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        mods: Vec<Mod>,
    },
    LockLabel {
        label: Leaf,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        mods: Vec<Mod>,
    },
    Run {
        command: Leaf,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        options: Vec<RunOption>,
        /// e.g. `exit 0`, `stdout contains "ok"`
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        expect: Vec<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        mods: Vec<Mod>,
    },
    /// An example table. Cells are source text (`"text"`, `0`, `/re/`, `_`).
    Cases {
        command: Leaf,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        options: Vec<RunOption>,
        header: Vec<Leaf>,
        rows: Vec<Vec<Leaf>>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        expect: Vec<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        mods: Vec<Mod>,
    },
    /// A property test. Bindings are source text such as `n in int(0, 9)`.
    Forall {
        bindings: Vec<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        runs: Option<Leaf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        seed: Option<Leaf>,
        command: Leaf,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        options: Vec<RunOption>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        expect: Vec<Leaf>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        mods: Vec<Mod>,
    },
}

/// A whole `.meta` file.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Document {
    /// Always `meta-spec/v1`.
    #[serde(default = "version")]
    pub format: String,
    pub items: Vec<Decl>,
}

pub const FORMAT: &str = "meta-spec/v1";

fn version() -> String {
    FORMAT.into()
}

/// Read a document, refusing fields it would otherwise ignore: a misspelled
/// `terminal` must not quietly weaken a spec.
pub fn read(v: &Value) -> Result<Document, String> {
    let v = strip_spans(v.clone());
    let doc: Document =
        serde_json::from_value(v.clone()).map_err(|e| format!("not a {FORMAT} document: {e}"))?;
    if doc.format != FORMAT {
        return Err(format!(
            "unsupported format `{}`, expected `{FORMAT}`",
            doc.format
        ));
    }
    let kept = serde_json::to_value(&doc).map_err(|e| e.to_string())?;
    match ignored(&v, &kept, "") {
        Some(at) => Err(format!("not a {FORMAT} document: unknown field `{at}`")),
        None => Ok(doc),
    }
}

fn ignored(given: &Value, kept: &Value, at: &str) -> Option<String> {
    match (given, kept) {
        (Value::Object(g), Value::Object(k)) => g.iter().find_map(|(key, v)| {
            let path = if at.is_empty() {
                key.clone()
            } else {
                format!("{at}.{key}")
            };
            match k.get(key) {
                Some(kv) => ignored(v, kv, &path),
                None => {
                    let empty = v.is_null()
                        || v == &Value::Bool(false)
                        || v.as_str() == Some("")
                        || v.as_array().is_some_and(Vec::is_empty);
                    (!empty && path != "$schema").then_some(path)
                }
            }
        }),
        (Value::Array(g), Value::Array(k)) => g
            .iter()
            .zip(k)
            .enumerate()
            .find_map(|(i, (g, k))| ignored(g, k, &format!("{at}[{i}]"))),
        _ => None,
    }
}

/// Drop every source location, leaving plain data.
pub fn strip_spans(v: Value) -> Value {
    match v {
        Value::Object(o) => {
            if o.len() == 2 {
                if let (Some(Value::String(text)), Some(Value::Array(_))) = (o.get("v"), o.get("s"))
                {
                    return Value::String(text.clone());
                }
            }
            Value::Object(
                o.into_iter()
                    .filter(|(k, _)| k != "span")
                    .map(|(k, v)| (k, strip_spans(v)))
                    .collect(),
            )
        }
        Value::Array(a) => Value::Array(a.into_iter().map(strip_spans).collect()),
        other => other,
    }
}

/// The JSON Schema of `meta-spec/v1`.
pub fn schema() -> Value {
    let mut v = serde_json::to_value(schemars::schema_for!(Document)).expect("schema serializes");
    if let Some(o) = v.as_object_mut() {
        o.insert("title".into(), "meta-spec/v1".into());
        o.insert(
            "$id".into(),
            "https://karamage.github.io/meta-lang-ide/meta-spec.v1.schema.json".into(),
        );
    }
    v
}
