import type { Diag } from "../engine/types";

export interface Frame {
  /** The action that led here; absent for the initial state. */
  action?: string;
  state: string;
  /** What the compiler said about this state: `broken`, `trigger`, ... */
  tag?: string;
}

export interface Counterexample {
  frames: Frame[];
  /** For a liveness failure: how the behaviour goes on forever. */
  forever?: string;
  /** Index the behaviour loops back to. */
  loopTo?: number;
}

const STATE = /^\s*state\s+(\d+)(?:\s+\(([^)]*)\))?\s*:\s*(.*)$/;
const STEP = /^\s*(?:step|loop)\s+\d+\s*:\s*(.*)$/;

/** Reads the trace the compiler prints under a failed machine check. */
export function parseCounterexample(d: Diag): Counterexample | undefined {
  for (const note of d.notes) {
    const frames: Frame[] = [];
    let action: string | undefined;
    let forever: string | undefined;
    let loopTo: number | undefined;
    for (const line of note.split("\n").slice(1)) {
      const state = STATE.exec(line);
      const step = STEP.exec(line);
      if (state) {
        frames.push({
          state: state[3]!.trim(),
          ...(action === undefined ? {} : { action }),
          ...(state[2] ? { tag: state[2] } : {}),
        });
        action = undefined;
      } else if (step) {
        action = step[1]!.trim();
      } else if (/\S/.test(line)) {
        forever = [forever, line.trim().replace(/^\.\.\./, "")].filter(Boolean).join(" ");
        const back = /(?:back to|repeats? from|stays in|loops? to) state (\d+)/.exec(line);
        if (back) loopTo = Number(back[1]);
      }
    }
    if (frames.length) {
      return {
        frames,
        ...(forever ? { forever } : {}),
        ...(loopTo === undefined ? {} : { loopTo }),
      };
    }
  }
  return undefined;
}

/** `{ a: 1, b: { x: 2 } } ‖ pay() at charge` -> fields and running threads. */
export function parseState(s: string): { fields: [string, string][]; threads: string[] } {
  const bar = s.indexOf(" ‖ ");
  const body = (bar < 0 ? s : s.slice(0, bar)).trim().replace(/^\{\s?/, "").replace(/\s?\}$/, "");
  const fields = split(body)
    .map((part): [string, string] => {
      const i = part.indexOf(":");
      return [part.slice(0, i).trim(), part.slice(i + 1).trim()];
    })
    .filter(([k]) => k);
  return { fields, threads: bar < 0 ? [] : split(s.slice(bar + 3)) };
}

function split(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === '"' && s[i - 1] !== "\\") quoted = !quoted;
    if (quoted) continue;
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "," && depth === 0) {
      out.push(s.slice(from, i).trim());
      from = i + 1;
    }
  }
  out.push(s.slice(from).trim());
  return out.filter(Boolean);
}

export function changedFields(before: string | undefined, after: string): Set<string> {
  if (before === undefined) return new Set();
  const old = new Map(parseState(before).fields);
  return new Set(parseState(after).fields.filter(([k, v]) => old.get(k) !== v).map(([k]) => k));
}
