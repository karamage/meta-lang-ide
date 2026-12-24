import type { Decl, Decision, Leaf, Pos, Row } from "../engine/types";

/**
 * Structural edits are plain text replacements at the places the compiler
 * reported. Text outside them, comments included, is never touched.
 */
export interface Edit {
  from: number;
  to: number;
  insert: string;
}

export const replace = (s: Pos, insert: string): Edit => ({ from: s[0], to: s[1], insert });

export function applyEdits(text: string, edits: Edit[]): string {
  return [...edits]
    .sort((a, b) => b.from - a.from)
    .reduce((t, e) => t.slice(0, e.from) + e.insert + t.slice(e.to), text);
}

/** A meta-lang string literal for `s`. */
export function quote(s: string): string {
  const lines = s.split("\n");
  const block =
    lines.length > 1 &&
    !s.includes('"""') &&
    !s.includes("\r") &&
    !s.endsWith('"') &&
    /\S/.test(lines[0]!) &&
    /\S/.test(lines.at(-1)!) &&
    lines.some((l) => /^\S/.test(l)) &&
    lines.every((l) => l === "" || /\S/.test(l));
  if (block) return `"""\n${s}\n"""`;
  const esc: Record<string, string> = { "\n": "\\n", "\t": "\\t", "\r": "\\r", "\0": "\\0", "\\": "\\\\", '"': '\\"' };
  return `"${s.replace(/[\n\t\r\0\\"]/g, (c) => esc[c]!)}"`;
}

/** Remove a node that sits on its own line(s), with the line break and a trailing comma. */
export function removeLines(text: string, s: Pos): Edit {
  let from = s[0];
  while (from > 0 && /[ \t]/.test(text[from - 1]!)) from--;
  let to = s[1];
  const tail = /^[ \t]*,/.exec(text.slice(to));
  if (tail) to += tail[0].length;
  const rest = /^[ \t]*\r?\n/.exec(text.slice(to));
  const ownLine = from === 0 || text[from - 1] === "\n";
  if (ownLine && rest) to += rest[0].length;
  else if (!ownLine) from = s[0];
  return { from, to, insert: "" };
}

/** Remove one item of a list separated by `sep` (`,` or `|`), with one separator. */
export function removeItem(text: string, items: Pos[], i: number, sep: string): Edit {
  const [from, to] = items[i]!;
  const next = items[i + 1];
  if (next) return { from, to: next[0], insert: "" };
  const prev = items[i - 1];
  if (prev) return { from: prev[1], to, insert: "" };
  const lead = text.lastIndexOf(sep, from);
  return { from: lead >= 0 && !text.slice(lead + 1, from).trim() ? lead : from, to, insert: "" };
}

/** Put `insert` on a new line after a node, stepping over a trailing comma. */
export function insertAfter(text: string, s: Pos, insert: string): Edit {
  const comma = /^[ \t]*,/.exec(text.slice(s[1]));
  const at = s[1] + (comma ? comma[0].length : 0);
  return { from: at, to: at, insert: `\n${insert}` };
}

/** Add a comma-separated member (record or state field, init value). */
export function appendField(text: string, last: Pos, insert: string): Edit {
  const comma = /^\s*,/.exec(text.slice(last[1]));
  const at = last[1] + (comma ? comma[0].length : 0);
  return { from: at, to: at, insert: `${comma ? "" : ","}\n${insert},` };
}

/** Add an item just before the closing brace of a block declaration. */
export function insertInside(text: string, block: Pos, insert: string): Edit {
  const at = text.lastIndexOf("}", block[1] - 1);
  return { from: at, to: at, insert: `\n${insert}\n` };
}

export function swap(text: string, a: Pos, b: Pos): Edit[] {
  return [replace(a, text.slice(...b)), replace(b, text.slice(...a))];
}

export const rowText = (cells: string[], output: string) => `| ${cells.join(" | ")} | -> | ${output} |`;

/** Where new rows go: below the last row, or below the header of an empty table. */
export function addRows(text: string, d: Decision, rows: string[]): Edit {
  const last = d.rows.at(-1);
  if (last) return insertAfter(text, last.span, rows.join("\n"));
  const head = text.indexOf("\n", d.outHeader?.s[1] ?? d.span[0]);
  return { from: head, to: head, insert: `\n${rows.join("\n")}` };
}

/** An output for a new row that is likely to type-check: reuse a neighbour's. */
export function defaultOutput(d: Decision, enums: Record<string, string[]> = {}): string {
  const last = d.rows.at(-1)?.output.v;
  const variants = enums[d.returns.v];
  if (variants?.[0]) return variants[0];
  if (d.returns.v === "Bool") return "false";
  if (last && /^-?[\d_]+$/.test(last)) return last;
  return /^(Int|\w+)/.test(d.returns.v) && d.returns.v !== "Str" ? (last ?? "0") : '""';
}

const WORD = /[A-Za-z_][\w-]*/g;

/** Every identifier in the text outside strings, regexes and comments. */
export function identifiers(text: string): { name: string; from: number }[] {
  const out: { name: string; from: number }[] = [];
  const skip = /"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|\/\/[^\n]*/g;
  let at = 0;
  const scan = (end: number) => {
    WORD.lastIndex = at;
    for (let m = WORD.exec(text); m && m.index < end; m = WORD.exec(text)) out.push({ name: m[0], from: m.index });
  };
  for (let m = skip.exec(text); m; m = skip.exec(text)) {
    scan(m.index);
    at = m.index + m[0].length;
  }
  scan(text.length);
  return out;
}

/**
 * Rename everywhere in a file. Because the new name must not occur yet, the
 * replacement is one-to-one and cannot capture another binding. `{name}`
 * placeholders in commands follow along.
 */
export function rename(text: string, from: string, to: string): Edit[] | string {
  if (from === to) return [];
  if (!/^[A-Za-z_][\w-]*$/.test(to)) return "names use letters, digits, _ and -, and start with a letter";
  if (RESERVED.has(to)) return `\`${to}\` is part of the language`;
  const ids = identifiers(text);
  if (ids.some((i) => i.name === to)) return `\`${to}\` is already used in this file`;
  const edits = ids.filter((i) => i.name === from).map((i) => ({ from: i.from, to: i.from + from.length, insert: to }));
  const hole = `{${from}}`;
  for (const m of text.matchAll(/"(?:\\.|[^"\\\n])*"/g)) {
    for (let i = m[0].indexOf(hole); i >= 0; i = m[0].indexOf(hole, i + 1)) {
      if (m[0][i - 1] === "$") continue;
      edits.push({ from: m.index + i + 1, to: m.index + i + 1 + from.length, insert: to });
    }
  }
  return edits;
}

export const KEYWORDS =
  "include let type symmetric fn law spec tier proof exhaustive base protect decision policy machine state init terminal invariant property reachable transition expect action fair strong fault scenario call reject verify bind json cli adr statement rationale governs status component owns packages uses forbids lock symbol label verified_by parent external internal waive reason expires req doc trace file files added lines in must not contain import have at most acyclic imports be indexed exists absent except layers each requires run cases forall exists timeout env stdin step choose await require ensure var ephemeral weight cost assume if then else match with and or implies iff always eventually until unless leads_to possibly hint advisory per true false depth max_states deadlocks reachability threads crashes traces steps seed runs old running enabled prob".split(
    " ",
  );
const RESERVED = new Set([
  ...KEYWORDS,
  ..."Int Bool Str List Set Map Option Some None self abs min max clamp len is_empty sum contains starts_with ends_with is_some is_none unwrap_or insert remove append set_at put get get_or keys values".split(" "),
]);

/** Depth-first walk over declarations. */
export function* walk(items: Decl[]): Generator<Decl> {
  for (const d of items) {
    yield d;
    if (d.kind === "spec" || d.kind === "req") yield* walk(d.items);
  }
}

export function declName(d: Decl): Leaf | undefined {
  if ("name" in d) return d.name as Leaf;
  if ("id" in d) return d.id as Leaf | undefined;
  return undefined;
}

export const rowSpans = (rows: Row[]): Pos[] => rows.map((r) => r.span);
