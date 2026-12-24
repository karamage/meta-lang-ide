import type { Action, Leaf, Machine, Named, Pos } from "../engine/types";
import { useT } from "../i18n";
import { appendField, insertAfter, insertInside, removeItem, removeLines, replace } from "../model/edits";
import { edit } from "../state/controller";
import { get, set, useApp } from "../state/store";
import { Icon } from "../app/icons";
import { Slot } from "./Slot";
import { type Status, Tombstone, statusIn } from "./status";
import { uniqueIn } from "./templates";

export function Drop({ span, name }: { span: Pos; name: string }) {
  const t = useT();
  return (
    <button type="button" className="mini drop" aria-label={t("Remove {0}", name)} title={t("Remove {0}", name)} onClick={() => void edit((text) => [removeLines(text, span)])}>
      <Icon name="close" size={12} />
    </button>
  );
}
export function Add({ what, onClick }: { what: string; onClick(): void }) {
  return (
    <button type="button" className="ghost-btn" onClick={onClick}>
      <Icon name="plus" size={12} /> {what}
    </button>
  );
}

/** Add text that needs names nobody uses yet. */
export const addTo = (make: (text: string, unique: (b: string) => string) => ReturnType<typeof replace> | ReturnType<typeof replace>[]) =>
  void edit((text) => {
    const e = make(text, uniqueIn(text));
    return Array.isArray(e) ? e : [e];
  });

function Claims({ title, items, m, formula, scope, proved }: {
  title: string;
  items: (Named & { formula?: Leaf })[];
  m: Machine;
  formula?: boolean;
  scope: string[];
  proved: (n: string) => Status;
}) {
  const a = useApp((s) => s.tree);
  if (!items.length) return null;
  const ok = (n: Named) => {
    const p = proved(n.name.v);
    return statusIn(a, n.span, p === "proved" || p === "bounded" ? p : undefined);
  };
  return (
    <section className="block">
      <h3>{title}</h3>
      {items.map((n, i) => {
        // Liveness and deadlock errors name the claim instead of pointing into it.
        const blamed = a?.diagnostics.some((d) => d.severity === "error" && d.message.includes(`\`${n.name.v}\``) && d.message.includes(`\`${m.name.v}\``));
        return (
          <div className={`claim ${blamed ? "bad" : ""}`} key={i}>
            <Tombstone status={blamed ? "refuted" : ok(n)} />
            <Slot leaf={n.name} kind="ident" label="name" className="name" />
            <Slot leaf={n.formula ?? n.expr} kind={formula ? "formula" : "expr"} label={n.name.v} scope={scope} className="wide" />
            <Drop span={n.span} name={n.name.v} />
          </div>
        );
      })}
    </section>
  );
}

const FAIRNESS = ["", "fair", "strong fair", "fault"];

function ActionRow({ a, m, scope }: { a: Action; m: Machine; scope: string[] }) {
  const t = useT();
  const tree = useApp((s) => s.tree);
  const inner = [...a.params.map((p) => p.name.v), ...(a.locals ?? []).map((l) => l.name.v), ...scope];
  const status = statusIn(tree, a.span, undefined);
  const many = a.steps.length > 1;
  const setFairness = (f: string) =>
    void edit((text) => {
      const at = text.lastIndexOf("action", a.name.s[0]);
      const from = a.fairness ? a.span[0] : at;
      return [{ from, to: at, insert: f ? `${f} ` : "" }];
    });
  return (
    <div className={`action ${status === "open" ? "" : "bad"}`}>
      <div className="action-head">
        <select aria-label={`${a.name.v}: fairness`} value={a.fairness ?? ""} onChange={(e) => setFairness(e.target.value)} className={a.fairness ? "on" : ""}>
          {FAIRNESS.map((f) => <option key={f} value={f}>{f || "action"}</option>)}
        </select>
        <Slot leaf={a.name} kind="ident" label="action name" className="name" />
        <span className="paren">(</span>
        {a.params.map((p, i) => (
          <span className="param" key={i}>
            <Slot leaf={p.name} kind="ident" label="parameter name" />
            <span className="tk-punct">:</span>
            <Slot leaf={p.type} kind="type" label={`${p.name.v}: type`} />
            <button type="button" className="mini" aria-label={t("Remove {0}", p.name.v)} onClick={() => void edit((x) => [removeItem(x, a.params.map((q) => q.span), i, ",")])}>
              <Icon name="close" size={11} />
            </button>
          </span>
        ))}
        <button
          type="button"
          className="mini"
          aria-label={t("Add {0}", t("parameter"))}
          title={t("Add {0}", t("parameter"))}
          onClick={() => addTo((text, u) => {
            const last = a.params.at(-1);
            const at = last ? last.span[1] : text.indexOf("(", a.name.s[1]) + 1;
            return { from: at, to: at, insert: `${last ? ", " : ""}${u("n")}: Int where self in 0..=3` };
          })}
        >
          <Icon name="plus" size={11} />
        </button>
        <span className="paren">)</span>
        {a.weight && <span className="tag">weight <Slot leaf={a.weight} kind="expr" label="weight" /></span>}
        {a.costs?.map((c, i) => <span className="tag" key={i}>{c.name.v} <Slot leaf={c.value} kind="expr" label={c.name.v} /></span>)}
        <Drop span={a.span} name={a.name.v} />
      </div>
      {a.locals?.map((l, i) => (
        <div className="line" key={i}>
          <span className="kw">var</span>
          <Slot leaf={l.name} kind="ident" label="variable" />
          <span className="tk-punct">:</span>
          <Slot leaf={l.type} kind="type" label={`${l.name.v}: type`} />
          <span className="tk-punct">=</span>
          <Slot leaf={l.value} kind="expr" label={l.name.v} />
          <Drop span={l.span} name={l.name.v} />
        </div>
      ))}
      {a.require && (
        <div className="line">
          <span className="kw">{t("when")}</span>
          <Slot leaf={a.require} kind="expr" label={`${a.name.v}: require`} scope={inner} className="wide" />
        </div>
      )}
      {a.steps.map((s, i) => (
        <div className="step" key={i}>
          <span className="kw">{s.label ? <Slot leaf={s.label} kind="ident" label="step name" /> : many ? `${t("step")} ${i + 1}` : t("then")}</span>
          <div className="step-body">
            {s.choose?.map((c, j) => (
              <div className="line" key={`c${j}`}>
                <span className="kw">choose</span>
                <Slot leaf={c.name} kind="ident" label="choice" />
                <span className="kw">in</span>
                <Slot leaf={c.value} kind="expr" label={c.name.v} scope={inner} />
              </div>
            ))}
            {s.await && (
              <div className="line">
                <span className="kw">{t("waits for")}</span>
                <Slot leaf={s.await} kind="expr" label={`${a.name.v}: await`} scope={inner} className="wide" />
              </div>
            )}
            {s.assigns.map((x, j) => (
              <div className="line assign" key={j}>
                <select aria-label="field" value={x.name.v} onChange={(e) => void edit(() => [replace(x.name.s, e.target.value)])}>
                  {[...new Set([x.name.v, ...m.state.map((f) => f.name.v), ...(a.locals ?? []).map((l) => l.name.v)])].map((n) => <option key={n}>{n}</option>)}
                </select>
                <span className="gets">←</span>
                <Slot leaf={x.value} kind="expr" label={`${a.name.v}: ${x.name.v}`} scope={inner} className="wide" />
                <Drop span={x.span} name={x.name.v} />
              </div>
            ))}
            <Add
              what={t("assignment")}
              onClick={() => {
                const used = new Set(s.assigns.map((x) => x.name.v));
                const f = m.state.find((v) => !used.has(v.name.v));
                if (!f) return;
                const line = `${f.name.v} = ${f.name.v}`;
                void edit((text) => {
                  const last = s.assigns.at(-1);
                  return [last ? insertAfter(text, last.span, line) : insertInside(text, s.span, line)];
                });
              }}
            />
          </div>
        </div>
      ))}
      {a.ensure && (
        <div className="line">
          <span className="kw">{t("ensures")}</span>
          <Slot leaf={a.ensure} kind="expr" label={`${a.name.v}: ensure`} scope={inner} className="wide" />
        </div>
      )}
      <div className="row-actions quiet">
        {!a.require && <Add what={t("guard")} onClick={() => void edit((text) => {
          const at = a.steps[0]?.span[0] ?? text.indexOf("{", a.name.s[1]) + 1;
          return [{ from: at, to: at, insert: "require true\n" }];
        })} />}
        <Add what={t("step")} onClick={() => void edit((text) => [a.steps.length ? insertAfter(text, a.steps.at(-1)!.span, "step {\n}") : insertInside(text, a.span, "step {\n}")])} />
        {!a.ensure && a.steps.length === 1 && <Add what={t("postcondition")} onClick={() => void edit((text) => [insertInside(text, a.span, "ensure true")])} />}
      </div>
    </div>
  );
}

const initialOf = (type: string) => (type === "Bool" ? "false" : "0");

export function MachineBody({ m }: { m: Machine }) {
  const t = useT();
  const proof = useApp((s) => s.tree?.proof?.machines.find((p) => p.name === m.name.v));
  const shown = useApp((s) => s.machine === m.name.v);
  const scope = m.state.map((f) => f.name.v);
  const initial = new Map(m.init.map((i) => [i.name.v, i]));
  const holds = (names: string[] | undefined) => (n: string): Status =>
    names?.includes(n) ? (proof?.exhaustive ? "proved" : "bounded") : "open";
  const inside = (snippet: (u: (b: string) => string) => string) => addTo((text, u) => insertInside(text, m.span, snippet(u)));

  return (
    <div className="machine">
      <section className="block">
        <h3>{t("State")}</h3>
        <table className="fields">
          <tbody>
            {m.state.map((f, i) => {
              const start = initial.get(f.name.v);
              return (
                <tr key={i}>
                  <td><Slot leaf={f.name} kind="ident" label={t("field")} className="name" /></td>
                  <td><Slot leaf={f.type} kind="type" label={`${f.name.v}: type`} className="wide" /></td>
                  <td>
                    {start && (
                      <span className="line">
                        <span className="kw">{t("starts as")}</span>
                        <Slot leaf={start.value} kind="expr" label={`${f.name.v}: ${t("starts as")}`} scope={get().tree?.enums?.[f.type.v] ?? ["true", "false"]} />
                      </span>
                    )}
                  </td>
                  <td>{f.ephemeral && <span className="tag">ephemeral</span>}</td>
                  <td>
                    {m.state.length > 1 && (
                      <button type="button" className="mini drop" aria-label={t("Remove {0}", f.name.v)} title={t("Remove {0}", f.name.v)} onClick={() => void edit((text) => [removeLines(text, f.span), ...(start ? [removeLines(text, start.span)] : [])])}>
                        <Icon name="close" size={12} />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Add what={t("field")} onClick={() => addTo((text, u) => {
          const n = u("flag");
          return [appendField(text, m.state.at(-1)!.span, `${n}: Bool`), appendField(text, m.init.at(-1)!.span, `${n}: ${initialOf("Bool")}`)];
        })} />
      </section>

      {m.terminal && (
        <section className="block">
          <h3>{t("Ends when")}</h3>
          <Slot leaf={m.terminal} kind="expr" label={t("Ends when")} scope={scope} className="wide" />
        </section>
      )}
      <Claims title={t("Must always hold")} items={m.invariants ?? []} m={m} scope={scope} proved={holds(proof?.invariants)} />
      <Claims title={t("On every step")} items={m.transitions ?? []} m={m} scope={scope} proved={holds(proof?.rules)} />
      <Claims title={t("Over time")} items={(m.properties ?? []) as unknown as (Named & { formula: Leaf })[]} m={m} formula scope={scope} proved={holds([...(proof?.liveness ?? []), ...(proof?.invariants ?? [])])} />
      <Claims title={t("Must be reachable")} items={m.reachables ?? []} m={m} scope={scope} proved={holds(proof?.goals?.map((g) => g.name))} />
      {!!m.expects?.length && (
        <section className="block">
          <h3>{t("Service levels")}</h3>
          {m.expects.map((e, i) => (
            <div className="claim" key={i}>
              <Tombstone status={proof?.proved ? "proved" : "open"} />
              <Slot leaf={e} kind="quant" label={t("Service levels")} scope={scope} className="wide" />
            </div>
          ))}
        </section>
      )}
      <div className="row-actions quiet">
        <Add what={t("invariant")} onClick={() => inside((u) => `invariant ${u("Safe")} {\ntrue\n}`)} />
        <Add what={t("property")} onClick={() => inside((u) => `property ${u("Progress")} {\nalways true\n}`)} />
        <Add what={t("goal")} onClick={() => inside((u) => `reachable ${u("CanHappen")} {\ntrue\n}`)} />
        <Add what={t("rule")} onClick={() => inside((u) => `transition ${u("OneWay")} {\ntrue\n}`)} />
      </div>

      <section className="block">
        <h3>{t("Actions")}</h3>
        {m.actions.map((a, i) => <ActionRow a={a} m={m} scope={scope} key={i} />)}
        <Add what={t("action")} onClick={() => addTo((text, u) => {
          const f = m.state[0]!.name.v;
          const code = `\naction ${u("do_something")}() {\nrequire true\nstep {\n${f} = ${f}\n}\n}`;
          const last = m.actions.at(-1);
          return last ? insertAfter(text, last.span, code) : insertInside(text, m.span, code);
        })} />
      </section>

      {!!m.scenarios?.length && (
        <section className="block">
          <h3>{t("Scenarios")}</h3>
          {m.scenarios.map((s, i) => (
            <div className="scenario" key={i}>
              <div className="claim">
                <Tombstone status={holds(proof?.scenarios)(s.name.v)} />
                <Slot leaf={s.name} kind="ident" label={t("scenario")} className="name" />
                <Drop span={s.span} name={s.name.v} />
              </div>
              <ol>{s.steps.map((x, j) => <li key={j}><Slot leaf={x} kind="step" label={`${s.name.v} ${j + 1}`} scope={[...m.actions.map((a) => a.name.v), ...scope]} className="wide" /></li>)}</ol>
            </div>
          ))}
        </section>
      )}
      {m.verify && (
        <section className="block">
          <h3>{t("Search limits")}</h3>
          <div className="limits">
            {Object.entries(m.verify).filter(([k]) => k !== "span").map(([k, v]) => (
              <span className="tag" key={k}>{k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)} <Slot leaf={v as Leaf} kind="expr" label={k} scope={["true", "false"]} /></span>
            ))}
          </div>
        </section>
      )}
      {!shown && (
        <button type="button" className="ghost-btn" onClick={() => set({ machine: m.name.v, run: undefined, panel: "behaviour", panelOpen: true })}>
          <Icon name="play" size={12} /> {t("Behaviour")}
        </button>
      )}
    </div>
  );
}
