/** Offsets are UTF-16 code units, the same as JavaScript strings. */
export type Pos = [number, number];

/** A value lifted from the source, and where it lives. */
export interface Leaf {
  v: string;
  s: Pos;
}
export type Glob = Leaf | { code: Leaf };

interface Node {
  span: Pos;
}
export interface Field extends Node {
  name: Leaf;
  type: Leaf;
  ephemeral?: boolean;
}
export interface Assign extends Node {
  name: Leaf;
  value: Leaf;
}
export interface Row extends Node {
  cells: Leaf[];
  output: Leaf;
}
export interface Named extends Node {
  name: Leaf;
  title?: Leaf;
  expr: Leaf;
}
export interface Property extends Node {
  name: Leaf;
  title?: Leaf;
  assume?: { action: Leaf; fairness: string; span: Pos }[];
  formula: Leaf;
}
export interface Step extends Node {
  label?: Leaf;
  choose?: Assign[];
  await?: Leaf;
  assigns: Assign[];
}
export interface Action extends Node {
  name: Leaf;
  fairness?: string;
  params: Field[];
  weight?: Leaf;
  costs?: Assign[];
  locals?: (Node & { name: Leaf; type: Leaf; value: Leaf })[];
  require?: Leaf;
  steps: Step[];
  ensure?: Leaf;
}
export interface Scenario extends Node {
  name: Leaf;
  steps: Leaf[];
}
export interface Bind extends Node {
  protocol: string;
  command: Leaf;
}
export type RunOption = { in: Leaf } | { timeout: Leaf } | { env: Assign } | { stdin: Leaf };
export type Mod = { hint: Leaf } | { advisory: boolean } | { per: Leaf[] };

export interface Machine extends Node {
  kind: "machine";
  name: Leaf;
  doc?: Leaf;
  state: Field[];
  init: Assign[];
  terminal?: Leaf;
  invariants?: Named[];
  properties?: Property[];
  reachables?: Named[];
  transitions?: Named[];
  expects?: Leaf[];
  actions: Action[];
  scenarios?: Scenario[];
  verify?: Record<string, Leaf> & Node;
  bind?: Bind;
}
export interface Decision extends Node {
  kind: "decision";
  name: Leaf;
  params: Field[];
  returns: Leaf;
  doc?: Leaf;
  policy?: Leaf;
  outHeader?: Leaf;
  rows: Row[];
  bind?: Bind;
}
export interface Component extends Node {
  kind: "component";
  id: Leaf;
  title?: Leaf;
  doc?: Leaf;
  parent?: Leaf;
  external?: boolean;
  internal?: boolean;
  owns?: Glob[];
  packages?: Glob[];
  uses?: Leaf[];
  forbids?: (Node & { targets: Leaf[]; per?: Leaf[]; reason?: Leaf })[];
  lockSymbols?: (Node & { symbol: Leaf; file?: Glob })[];
  lockLabels?: Leaf[];
  verifiedBy?: Glob[];
}
export interface Adr extends Node {
  kind: "adr";
  id: Leaf;
  title: Leaf;
  statement?: Leaf;
  rationale?: Leaf;
  rejected?: (Node & { slug: Leaf; reason: Leaf })[];
  governs?: Leaf[];
  status?: Leaf;
}
export interface Req extends Node {
  kind: "req";
  id?: Leaf;
  title?: Leaf;
  per?: Leaf[];
  items: Decl[];
}
export interface Spec extends Node {
  kind: "spec";
  name: Leaf;
  items: Decl[];
}
export interface Cases extends Node {
  kind: "cases";
  command: Leaf;
  header: Leaf[];
  rows: Leaf[][];
}

export type Decl =
  | Machine
  | Decision
  | Component
  | Adr
  | Req
  | Spec
  | Cases
  | (Node & { kind: "enum"; name: Leaf; symmetric?: boolean; variants: Leaf[] })
  | (Node & { kind: "record"; name: Leaf; fields: Field[] })
  | (Node & { kind: "alias"; name: Leaf; type: Leaf })
  | (Node & { kind: "fn"; name: Leaf; params: Field[]; returns: Leaf; body: Leaf })
  | (Node & { kind: "law"; name: Leaf; title?: Leaf; doc?: Leaf; body: Leaf })
  | (Node & { kind: "let"; name: Leaf; value: Leaf })
  | (Node & { kind: "include"; path: Leaf })
  | (Node & { kind: "tier"; value: Leaf })
  | (Node & { kind: "doc"; text: Leaf })
  | (Node & {
      kind: "waive";
      target: Leaf;
      scope?: Glob;
      reason: Leaf;
      expires?: Leaf;
    })
  | (Node & { kind: "run"; command: Leaf; options?: RunOption[]; expect?: Leaf[]; mods?: Mod[] })
  /** Everything else is edited as one piece of source. */
  | (Node & { kind: OtherKind });

export type OtherKind =
  | "proofExhaustive"
  | "base"
  | "protect"
  | "trace"
  | "file"
  | "files"
  | "addedLines"
  | "layers"
  | "json"
  | "jsonContract"
  | "each"
  | "lockSymbol"
  | "lockLabel"
  | "forall";

export interface Doc {
  format: string;
  items: Decl[];
}

export interface Diag {
  severity: "error" | "warning";
  code: string;
  message: string;
  span: Pos;
  line: number;
  col: number;
  label?: string | null;
  help?: string | null;
  notes: string[];
  secondary?: { span: Pos; label: string } | null;
}

export interface Graph {
  states: string[];
  fields: Record<string, string>[];
  depths: number[];
  terminal: number[];
  edges: [number, number, string][];
}
export interface MachineProof {
  name: string;
  proved: boolean;
  verdict?: string;
  states?: number;
  transitions?: number;
  exhaustive?: boolean;
  bounds?: string[];
  invariants?: string[];
  rules?: string[];
  liveness?: string[];
  goals?: { name: string; steps: number }[];
  scenarios?: string[];
  graph?: Graph | null;
}
export interface DecisionProof {
  name: string;
  verdict: string;
  exhaustive: boolean;
  vectors: { row: number; args: string[]; expected: string }[];
}
export interface LawProof {
  name: string;
  verdict: string;
  exhaustive: boolean;
  vacuous: boolean;
}

export interface Analysis {
  syntax: boolean;
  diagnostics: Diag[];
  doc?: Doc;
  proof?: {
    typed: boolean;
    us: number;
    laws: LawProof[];
    decisions: DecisionProof[];
    machines: MachineProof[];
  };
  missing?: Record<string, string[][]>;
  enums?: Record<string, string[]>;
  aliases?: Record<string, string>;
  records?: Record<string, string[]>;
  fns?: string[];
}

export interface TraceReport {
  machine: string;
  init: string;
  steps: { action: string; state: string; diff: string[] }[];
  completed: boolean;
  blocked_at?: { requested: string; available: string[] } | null;
  violation?: { code: string; message: string } | null;
  extensions: { path: string[]; state: string; terminal: boolean }[];
}

export interface Finding {
  message?: string;
  path?: string;
  file?: string;
  line?: number;
  [k: string]: unknown;
}
export interface CheckResult {
  passed: boolean;
  requirements: {
    id?: string;
    title?: string;
    status: string;
    checks: {
      kind: string;
      status: string;
      contract?: string;
      label?: string;
      summary?: string;
      findings: Finding[];
      [k: string]: unknown;
    }[];
  }[];
  reconcile: {
    modeled_files: number;
    total_source_files: number;
    unowned_files: string[];
    agreements: Edge[];
    divergences: Edge[];
    failing_forbids: Edge[];
  };
}
export interface Edge {
  from: string;
  to: string;
  [k: string]: unknown;
}
