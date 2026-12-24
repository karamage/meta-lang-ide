import type { Action, Analysis, Decision, Diag, Machine } from "../engine/types";
import type { T } from "../i18n";
import { addRows, defaultOutput, type Edit, replace, rowText, walk } from "../model/edits";

export interface Fix {
  label: string;
  edits(text: string): Edit[];
}

/** Repairs that are safe to offer because the compiler named them. */
export function fixesFor(d: Diag, a: Analysis, text: string, t: T): Fix[] {
  const out: Fix[] = [];
  const all = [...walk(a.doc?.items ?? [])];
  const holds = (span: [number, number]) => span[0] <= d.span[0] && d.span[1] <= span[1];
  if (d.code === "E0510") {
    const table = all.find((x): x is Decision => x.kind === "decision" && holds(x.span));
    const rows = table && a.missing?.[table.name.v];
    if (table && rows?.length) {
      out.push({
        label: rows.length === 1 ? t("Add the missing row") : t("Add {0} missing rows", rows.length),
        edits: (s) => [addRows(s, table, rows.map((r) => rowText(r, defaultOutput(table, a.enums ?? {}))))],
      });
    }
  }
  if (d.code === "E0540") {
    const help = [d.help, ...d.notes].join("\n");
    const names = /^(.*?) could leave the loop but/m.exec(help)?.[1]?.match(/`(\w+)/g)?.map((n) => n.slice(1)) ?? [];
    const machine = /machine `([^`]+)`/.exec(d.message)?.[1];
    const m = all.find((x): x is Machine => x.kind === "machine" && (x.name.v === machine || holds(x.span)));
    for (const n of new Set(names)) {
      const action: Action | undefined = m?.actions.find((x) => x.name.v === n && !x.fairness);
      if (action) out.push({ label: t("Make `{0}` fair", n), edits: () => [{ from: action.span[0], to: action.span[0], insert: "fair " }] });
    }
  }
  const meant = /did you mean `([\w-]+)`/.exec(d.help ?? "")?.[1];
  if (meant && /^[\w-]+$/.test(text.slice(...d.span))) {
    out.push({ label: t("Replace with `{0}`", meant), edits: () => [replace(d.span, meant)] });
  }
  return out;
}
