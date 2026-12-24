import { useRef } from "react";
import type { Decision, Field } from "../engine/types";
import { useT } from "../i18n";
import { addRows, defaultOutput, removeItem, removeLines, replace, rowText, swap } from "../model/edits";
import { edit } from "../state/controller";
import { useApp } from "../state/store";
import { Icon, IconButton } from "../app/icons";
import { Slot } from "./Slot";
import { errorsIn } from "./status";

/** Patterns that fit a column, offered as completions. */
function patterns(p: Field, enums: Record<string, string[]>, aliases: Record<string, string>): string[] {
  const base = /^Option</.test(p.type.v) ? "Option" : (aliases[p.type.v] ?? p.type.v);
  const variants = enums[p.type.v];
  if (variants) return ["_", ...variants];
  if (base.startsWith("Bool")) return ["_", "true", "false"];
  if (base === "Option") return ["_", "None"];
  return ["_"];
}

const freshParam = (d: Decision) => {
  const taken = new Set(d.params.map((p) => p.name.v));
  let n = "input";
  for (let i = 2; taken.has(n); i++) n = `input${i}`;
  return n;
};

/** Header plus rows as text, for edits that touch every line of the table. */
function tableText(d: Decision, names: string[], cell: (row: number) => string[]): string {
  return [
    `| ${names.join(" | ")} | -> | ${d.outHeader?.v ?? "result"} |`,
    ...d.rows.map((r, i) => rowText(cell(i), r.output.v)),
  ].join("\n");
}

export function DecisionTable({ d }: { d: Decision }) {
  const t = useT();
  const a = useApp((s) => s.tree);
  const ref = useRef<HTMLTableElement>(null);
  const enums = a?.enums ?? {};
  const missing = a?.missing?.[d.name.v] ?? [];

  const move = (row: number, col: number) => {
    const el = ref.current?.querySelector<HTMLTextAreaElement>(`[data-cell="${row}:${col}"] textarea`);
    el?.focus();
    el?.select();
    return !!el;
  };
  const keys = (row: number, col: number) => (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    const go =
      e.key === "ArrowDown" || (e.key === "Enter" && !e.shiftKey) ? [row + 1, col]
      : e.key === "ArrowUp" ? [row - 1, col]
      : e.key === "ArrowRight" && el.selectionStart === el.value.length ? [row, col + 1]
      : e.key === "ArrowLeft" && el.selectionEnd === 0 ? [row, col - 1]
      : undefined;
    if (go && move(go[0]!, go[1]!)) e.preventDefault();
  };

  const add = (rows: string[][]) => void edit((text) => [addRows(text, d, rows.map((r) => rowText(r, defaultOutput(d, enums))))]);
  const rewrite = (names: string[], cell: (row: number) => string[], params: (text: string) => ReturnType<typeof replace>) =>
    void edit((text) => {
      const from = text.indexOf("|", d.returns.s[1]);
      // The header is the first line that starts with a bar.
      const start = Math.max(from, text.lastIndexOf("\n", d.outHeader!.s[0]) + 1);
      const end = d.rows.at(-1)?.span[1] ?? text.indexOf("\n", d.outHeader!.s[1]);
      return [params(text), { from: start, to: end, insert: tableText(d, names, cell) }];
    });
  const addColumn = () => {
    const name = freshParam(d);
    const last = d.params.at(-1)!;
    rewrite([...d.params.map((p) => p.name.v), name], (i) => [...d.rows[i]!.cells.map((c) => c.v), "_"], () => ({
      from: last.span[1], to: last.span[1], insert: `, ${name}: Bool`,
    }));
  };
  const removeColumn = (col: number) =>
    rewrite(
      d.params.filter((_, i) => i !== col).map((p) => p.name.v),
      (i) => d.rows[i]!.cells.filter((_, c) => c !== col).map((c) => c.v),
      (text) => removeItem(text, d.params.map((p) => p.span), col, ","),
    );

  return (
    <div className="table-wrap">
      <table className="decision" ref={ref}>
        <thead>
          <tr>
            {d.params.map((p, i) => (
              <th key={i} scope="col">
                <span className="col-head">
                  <Slot leaf={p.name} kind="ident" label={t("parameter")} />
                  {d.params.length > 1 && (
                    <button type="button" className="mini" aria-label={t("Remove {0}", p.name.v)} title={t("Remove {0}", p.name.v)} onClick={() => removeColumn(i)}>
                      <Icon name="close" size={11} />
                    </button>
                  )}
                </span>
                <Slot leaf={p.type} kind="type" label={`${p.name.v}: type`} className="sub" />
              </th>
            ))}
            <th className="add-col">
              <button type="button" className="mini" aria-label={t("Add {0}", t("parameter"))} title={t("Add {0}", t("parameter"))} onClick={addColumn}>
                <Icon name="plus" size={11} />
              </button>
            </th>
            <th scope="col" className="out">
              <span className="col-head">{d.outHeader?.v ?? d.name.v}</span>
              <Slot leaf={d.returns} kind="type" label="result type" className="sub" />
            </th>
            <td />
          </tr>
        </thead>
        <tbody>
          {d.rows.map((r, i) => {
            const bad = errorsIn(a, r.span).length > 0 || (a?.diagnostics ?? []).some((x) => x.secondary && x.secondary.span[0] >= r.span[0] && x.secondary.span[1] <= r.span[1]);
            return (
              <tr key={i} className={bad ? "bad" : ""}>
                {r.cells.map((c, j) => (
                  <td key={j} data-cell={`${i}:${j}`} className={c.v === "_" ? "any" : ""}>
                    <Slot leaf={c} kind="cell" label={`${d.params[j]?.name.v ?? j}, ${t("row")} ${i + 1}`} scope={d.params[j] ? patterns(d.params[j], enums, a?.aliases ?? {}) : []} onKey={keys(i, j)} />
                  </td>
                ))}
                <td className="arrow" aria-hidden="true">→</td>
                <td className="out" data-cell={`${i}:${r.cells.length}`}>
                  <Slot leaf={r.output} kind="expr" label={`${d.outHeader?.v ?? "result"}, ${t("row")} ${i + 1}`} scope={[...(enums[d.returns.v] ?? []), ...d.params.map((p) => p.name.v)]} onKey={keys(i, r.cells.length)} />
                </td>
                <td className="row-tools">
                  <button type="button" className="mini" disabled={i === 0} aria-label={t("Move up")} title={t("Move up")} onClick={() => void edit((text) => swap(text, d.rows[i - 1]!.span, r.span))}>
                    <Icon name="up" size={12} />
                  </button>
                  <button type="button" className="mini" disabled={d.rows.length < 2} aria-label={t("Remove {0}", `${t("row")} ${i + 1}`)} title={t("Remove {0}", t("row"))} onClick={() => void edit((text) => [removeLines(text, r.span)])}>
                    <Icon name="close" size={12} />
                  </button>
                </td>
              </tr>
            );
          })}
          {missing.slice(0, 6).map((cells, i) => (
            <tr key={`m${i}`} className="missing">
              {cells.map((c, j) => <td key={j}>{c}</td>)}
              <td className="arrow" aria-hidden="true">→</td>
              <td className="out">?</td>
              <td className="row-tools">
                <IconButton name="plus" label={t("Add the missing row")} onClick={() => add([cells])} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row-actions">
        {missing.length > 0 && (
          <button type="button" className="fix" onClick={() => add(missing)}>
            {missing.length === 1 ? t("Add the missing row") : t("Add {0} missing rows", missing.length)}
          </button>
        )}
        <button type="button" className="ghost-btn" onClick={() => add([d.params.map(() => "_")])}>
          <Icon name="plus" size={12} /> {t("row")}
        </button>
      </div>
    </div>
  );
}
