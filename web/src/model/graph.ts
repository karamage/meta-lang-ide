import dagre from "@dagrejs/dagre";
import type { Graph } from "../engine/types";

export interface GNode {
  id: string;
  title: string;
  lines: string[];
  /** The engine's state indices drawn as this node. */
  states: number[];
  terminal: boolean;
  initial: boolean;
}
export interface GEdge {
  from: string;
  to: string;
  labels: string[];
}
export interface View {
  nodes: GNode[];
  edges: GEdge[];
}
export interface Placed extends View {
  at: Map<string, { x: number; y: number; w: number; h: number }>;
  paths: { edge: GEdge; points: { x: number; y: number }[] }[];
  width: number;
  height: number;
}

export const ALL = "*";
/** Only the run being looked at and what could have happened instead. */
export const NEAR = "~";
/** Beyond this many boxes a graph stops being readable, so states are grouped. */
const READABLE = 26;

/** Fields worth grouping by: few distinct values, but more than one. */
export function groupings(g: Graph): string[] {
  const names = Object.keys(g.fields[0] ?? {}).filter((n) => !n.startsWith("__"));
  return names.filter((n) => {
    const v = new Set(g.fields.map((f) => f[n]));
    return v.size > 1 && v.size <= 12 && v.size < g.states.length;
  });
}

export function defaultGrouping(g: Graph): string {
  if (g.states.length <= READABLE) return ALL;
  const options = groupings(g);
  const symbolic = options.find((n) => g.fields.every((f) => /^[A-Za-z]/.test(f[n] ?? "") && !/^(true|false)$/.test(f[n]!)));
  return symbolic ?? NEAR;
}

/** The states of a run and their direct successors, the run's own states first. */
export function around(g: Graph, path: string[]): Set<number> {
  const index = new Map(g.states.map((s, i) => [s, i]));
  const run = path.flatMap((s) => index.get(s) ?? []);
  const keep = new Set(run.length ? run : [0]);
  const limit = Math.max(14, keep.size + 4);
  // Nearest to the end first: that is where the reader is looking.
  for (const at of [...keep].reverse()) {
    for (const [from, to] of g.edges) if (from === at && keep.size < limit) keep.add(to);
  }
  return keep;
}

const actionName = (label: string) => label.replace(/\(.*?\)/, "");

/** The state space as it is, or folded by the value of one field. */
export function view(g: Graph, by: string, keep?: Set<number>): View {
  if (keep) by = ALL;
  const names = Object.keys(g.fields[0] ?? {}).filter((n) => !n.startsWith("__"));
  const lead =
    names.find((n) => g.fields.every((f) => /^[A-Z]/.test(f[n] ?? "")) && new Set(g.fields.map((f) => f[n])).size > 1) ??
    names[0];
  const key = (i: number) => (by === ALL ? String(i) : (g.fields[i]![by] ?? "?"));
  const nodes = new Map<string, GNode>();
  g.states.forEach((label, i) => {
    if (keep && !keep.has(i)) return;
    const id = key(i);
    const n = nodes.get(id);
    if (n) {
      n.states.push(i);
      n.terminal &&= g.terminal.includes(i);
      return;
    }
    const f = g.fields[i]!;
    const threads = label.split(" ‖ ")[1];
    nodes.set(id, {
      id,
      title: by === ALL ? (lead ? `${/^[A-Z]/.test(f[lead]!) ? "" : `${lead} `}${f[lead]}` : "·") : id,
      lines:
        by === ALL
          ? [
              ...names.filter((n) => n !== lead).map((n) => `${n} ${f[n]}`),
              ...(threads ? threads.split(/, (?=\d×|\w+\()/).map((t) => `‖ ${t}`) : []),
            ]
          : [],
      states: [i],
      terminal: g.terminal.includes(i),
      initial: i === 0,
    });
  });
  if (by !== ALL) for (const n of nodes.values()) n.lines = [`${n.states.length} state${n.states.length > 1 ? "s" : ""}`];
  const edges = new Map<string, GEdge>();
  for (const [from, to, label] of g.edges) {
    if (keep && !(keep.has(from) && keep.has(to))) continue;
    const [a, b] = [key(from), key(to)];
    if (by !== ALL && a === b) continue;
    const name = by === ALL ? label : actionName(label);
    const e = edges.get(`${a}\0${b}`);
    if (!e) edges.set(`${a}\0${b}`, { from: a, to: b, labels: [name] });
    else if (!e.labels.includes(name)) e.labels.push(name);
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function edgeLabel(e: GEdge): string {
  const [a, b] = e.labels;
  const text = e.labels.length === 1 ? a! : e.labels.length === 2 ? `${a}, ${b}` : `${a} +${e.labels.length - 1}`;
  return clip(text, 30);
}

export function layout(v: View, dir: "LR" | "TB" = "LR"): Placed {
  const g = new dagre.graphlib.Graph({ multigraph: false });
  g.setGraph({ rankdir: dir, nodesep: 22, ranksep: 58, edgesep: 12, marginx: 16, marginy: 16 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of v.nodes) {
    n.lines = n.lines.slice(0, 5).map((l) => clip(l, 28));
    const chars = Math.max(n.title.length * 1.1, ...n.lines.map((l) => l.length * 0.92), 6);
    g.setNode(n.id, { width: Math.round(chars * 7.3 + 24), height: 26 + n.lines.length * 15 + (n.lines.length ? 4 : 2) });
  }
  const small = v.edges.length <= 60;
  for (const e of v.edges) {
    g.setEdge(e.from, e.to, small ? { width: edgeLabel(e).length * 6.2 + 8, height: 14, labelpos: "c" } : { width: 0, height: 0 });
  }
  dagre.layout(g);
  const at = new Map(
    v.nodes.map((n) => {
      const p = g.node(n.id) as { x: number; y: number; width: number; height: number };
      return [n.id, { x: p.x, y: p.y, w: p.width, h: p.height }] as const;
    }),
  );
  const paths = v.edges.map((edge) => ({
    edge,
    points: ((g.edge(edge.from, edge.to) as { points?: { x: number; y: number }[] }).points ?? []).slice(),
  }));
  const size = g.graph() as { width?: number; height?: number };
  return { ...v, at, paths, width: size.width ?? 0, height: size.height ?? 0 };
}

/** A smooth path through dagre's control points. */
export function curve(p: { x: number; y: number }[]): string {
  if (p.length < 2) return "";
  let d = `M${p[0]!.x},${p[0]!.y}`;
  for (let i = 1; i < p.length - 1; i++) {
    const mid = i === p.length - 2 ? p[i + 1]! : { x: (p[i]!.x + p[i + 1]!.x) / 2, y: (p[i]!.y + p[i + 1]!.y) / 2 };
    d += `Q${p[i]!.x},${p[i]!.y} ${mid.x},${mid.y}`;
  }
  return p.length === 2 ? `${d}L${p[1]!.x},${p[1]!.y}` : d;
}
