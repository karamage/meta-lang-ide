import { useEffect, useRef, useState } from "react";
import type { Adr, Component, Decl, Field, Glob, Leaf, Pos } from "../engine/types";
import { type T, useT } from "../i18n";
import { appendField, declName, insertAfter, insertInside, quote, removeItem, removeLines, replace, swap } from "../model/edits";
import { edit, goto } from "../state/controller";
import { get, isMeta, useApp } from "../state/store";
import { Icon, IconButton } from "../app/icons";
import { DecisionTable } from "./DecisionTable";
import { Add, addTo, Drop, MachineBody } from "./MachineCard";
import { Slot } from "./Slot";
import { declStatus, errorsIn, type Status, Tombstone } from "./status";
import { specOf, type Template, templates, uniqueIn } from "./templates";

export const anchor = (d: Decl) => `decl-${d.kind}-${declName(d)?.v ?? d.span[0]}`;

/** What a declaration is called in the interface. */
export function kindLabel(t: T, d: Decl): string {
  switch (d.kind) {
    case "enum": return t("Enum");
    case "alias": return t("Range type");
    case "record": return t("Record");
    case "fn": return t("Function");
    case "law": return t("Law");
    case "decision": return t("Decision table");
    case "machine": return t("State machine");
    case "req": return t("Requirement");
    case "adr": return t("Decision record");
    case "component": return t("Component");
    case "run": case "cases": case "forall": return t("Command check");
    case "files": case "file": case "addedLines": case "layers": case "json": case "jsonContract": case "each": return t("File rule");
    default: return d.kind;
  }
}

/** Declarations short enough to read as a single line of source. */
const PLAIN = new Set(["let", "include", "tier", "proofExhaustive", "base", "protect", "trace", "file", "files", "addedLines", "layers", "json", "jsonContract", "each", "lockSymbol", "lockLabel", "forall", "run", "cases", "waive"]);

function Names({ items, scope, label, sep = "," }: { items: Leaf[]; scope: string[]; label: string; sep?: "," | "|" }) {
  const t = useT();
  const spare = scope.filter((s) => !items.some((i) => i.v === s));
  return (
    <span className="chips">
      {items.map((v, i) => (
        <span className="chip" key={i}>
          {sep === "|" ? <Slot leaf={v} kind="ident" label={label} /> : <span className="chip-text">{v.v}</span>}
          {(sep === "," || items.length > 2) && (
            <button type="button" className="mini" aria-label={t("Remove {0}", v.v)} title={t("Remove {0}", v.v)} onClick={() => void edit((text) => [removeItem(text, items.map((x) => x.s), i, sep)])}>
              <Icon name="close" size={11} />
            </button>
          )}
        </span>
      ))}
      {sep === "|" ? (
        <button type="button" className="mini add" aria-label={t("Add {0}", label)} title={t("Add {0}", label)} onClick={() => addTo((_, u) => ({ from: items.at(-1)!.s[1], to: items.at(-1)!.s[1], insert: ` | ${u("New")}` }))}>
          <Icon name="plus" size={12} />
        </button>
      ) : (
        spare.length > 0 && <PickOne label={t("Add {0}", label)} options={spare} onPick={(n) => void edit(() => [{ from: items.at(-1)!.s[1], to: items.at(-1)!.s[1], insert: `, ${n}` }])} />
      )}
    </span>
  );
}

function PickOne({ label, options, onPick }: { label: string; options: string[]; onPick(v: string): void }) {
  return (
    <select className="pick" aria-label={label} value="" onChange={(e) => e.target.value && onPick(e.target.value)}>
      <option value="">＋ {label}</option>
      {options.map((o) => <option key={o}>{o}</option>)}
    </select>
  );
}

function Globs({ items, label }: { items: Glob[]; label: string }) {
  const span: Pos = [start(items[0]!), end(items.at(-1)!)];
  const text = items.map((g) => ("code" in g ? g.code.v : quote(g.v))).join(", ");
  return <Slot leaf={{ v: text, s: span }} kind="globs" label={label} className="wide" />;
}
const start = (g: Glob) => ("code" in g ? g.code.s[0] : g.s[0]);
const end = (g: Glob) => ("code" in g ? g.code.s[1] : g.s[1]);

function Prose({ leaf, label, absent, className = "" }: { leaf: Leaf | undefined; label: string; absent?: () => void; className?: string }) {
  const t = useT();
  if (!leaf) return absent ? <Add what={t("title")} onClick={absent} /> : null;
  return <Slot leaf={leaf} kind="prose" label={label} className={`wide ${className}`} />;
}

function FieldRows({ fields }: { fields: Field[] }) {
  const t = useT();
  return (
    <>
      <table className="fields">
        <tbody>
          {fields.map((f, i) => (
            <tr key={i}>
              <td><Slot leaf={f.name} kind="ident" label={t("field")} className="name" /></td>
              <td><Slot leaf={f.type} kind="type" label={`${f.name.v}: type`} className="wide" /></td>
              <td>{fields.length > 1 && <Drop span={f.span} name={f.name.v} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Add what={t("field")} onClick={() => addTo((text, u) => appendField(text, fields.at(-1)!.span, `${u("field")}: Int`))} />
    </>
  );
}

function AdrBody({ d }: { d: Adr }) {
  const t = useT();
  const all = useApp((s) => s.tree?.doc?.items);
  const targets = (specOf(all ?? [])?.items ?? []).filter((x) => x.kind === "component" || x.kind === "req").flatMap((x) => declName(x)?.v ?? []);
  return (
    <dl className="record">
      <dt>{t("Decision")}</dt>
      <dd>{d.statement ? <Prose leaf={d.statement} label={t("Decision")} /> : <Add what={t("Decision")} onClick={() => void edit((x) => [insertInside(x, d.span, 'statement "What we do."')])} />}</dd>
      <dt>{t("because")}</dt>
      <dd>{d.rationale ? <Prose leaf={d.rationale} label={t("because")} /> : <Add what={t("because")} onClick={() => void edit((x) => [insertInside(x, d.span, 'rationale "Why we do it."')])} />}</dd>
      <dt>{t("Rejected")}</dt>
      <dd>
        {d.rejected?.map((r, i) => (
          <div className="line" key={i}>
            <Slot leaf={r.slug} kind="ident" label={t("alternative")} className="name struck" />
            <Slot leaf={r.reason} kind="prose" label={r.slug.v} className="wide" />
            <Drop span={r.span} name={r.slug.v} />
          </div>
        ))}
        <Add what={t("alternative")} onClick={() => addTo((x, u) => insertInside(x, d.span, `reject ${u("other_idea")} "Why not."`))} />
      </dd>
      <dt>{t("Governs")}</dt>
      <dd>
        {d.governs?.length ? <Names items={d.governs} scope={targets} label={t("Governs")} /> : targets.length > 0 && <PickOne label={t("Governs")} options={targets} onPick={(n) => void edit((x) => [insertInside(x, d.span, `governs ${n}`)])} />}
      </dd>
    </dl>
  );
}

function ComponentBody({ d }: { d: Component }) {
  const t = useT();
  const spec = useApp((s) => specOf(s.tree?.doc?.items ?? []));
  const others = (spec?.items ?? []).filter((x) => x.kind === "component" && x.id.v !== d.id.v).map((x) => (x as Component).id.v);
  const adrs = (spec?.items ?? []).filter((x) => x.kind === "adr").map((x) => (x as Adr).id.v);
  const forbidden = new Set(d.forbids?.flatMap((f) => f.targets.map((x) => x.v)));
  return (
    <dl className="record">
      {d.doc && (<><dt>{t("Context")}</dt><dd><Prose leaf={d.doc} label={t("Context")} /></dd></>)}
      {d.owns?.length ? (<><dt>{t("Owns")}</dt><dd><Globs items={d.owns} label={t("Owns")} /></dd></>) : null}
      {d.packages?.length ? (<><dt>{t("External packages")}</dt><dd><Globs items={d.packages} label={t("External packages")} /></dd></>) : null}
      <dt>{t("Uses")}</dt>
      <dd>
        {d.uses?.length ? <Names items={d.uses} scope={others.filter((o) => !forbidden.has(o))} label={t("dependency")} /> : others.length > 0 && <PickOne label={t("dependency")} options={others.filter((o) => !forbidden.has(o))} onPick={(n) => void edit((x) => [insertInside(x, d.span, `uses ${n}`)])} />}
      </dd>
      <dt>{t("Must not use")}</dt>
      <dd>
        {d.forbids?.map((f, i) => (
          <div className="line forbid" key={i}>
            <Names items={f.targets} scope={others} label={t("boundary")} />
            {f.per?.map((p) => <span className="tag" key={p.v}>{p.v}</span>)}
            {f.reason && <><span className="kw">{t("because")}</span><Slot leaf={f.reason} kind="prose" label={t("because")} className="wide" /></>}
            <Drop span={f.span} name={f.targets.map((x) => x.v).join(", ")} />
          </div>
        ))}
        {others.length > 0 && <PickOne label={t("boundary")} options={others.filter((o) => !forbidden.has(o) && !d.uses?.some((u) => u.v === o))} onPick={(n) => void edit((x) => [insertInside(x, d.span, `forbids ${n}${adrs[0] ? ` per ${adrs[0]}` : ""} reason "Say why."`)])} />}
      </dd>
      {(d.lockSymbols?.length || d.lockLabels?.length || d.verifiedBy?.length) ? (
        <>
          <dt>{t("Pinned")}</dt>
          <dd className="chips">
            {d.lockSymbols?.map((l, i) => <span className="chip" key={i}><Slot leaf={l.symbol} kind="prose" label={t("Pinned")} /></span>)}
            {d.lockLabels?.map((l, i) => <span className="chip" key={`l${i}`}><Slot leaf={l} kind="prose" label={t("Pinned")} /></span>)}
            {d.verifiedBy?.length ? <Globs items={d.verifiedBy} label="verified_by" /> : null}
          </dd>
        </>
      ) : null}
    </dl>
  );
}

function Signature({ params }: { params: Field[] }) {
  return (
    <>
      <span className="paren">(</span>
      {params.map((p, i) => (
        <span className="param" key={i}>
          <Slot leaf={p.name} kind="ident" label="parameter" />
          <span className="tk-punct">:</span>
          <Slot leaf={p.type} kind="type" label={`${p.name.v}: type`} />
        </span>
      ))}
      <span className="paren">)</span>
    </>
  );
}

function Body({ d }: { d: Decl }) {
  const t = useT();
  const source = useApp((s) => s.project.files[s.project.spec] ?? "");
  switch (d.kind) {
    case "enum":
      return <Names items={d.variants} scope={[]} label={t("variant")} sep="|" />;
    case "alias":
      return <Slot leaf={d.type} kind="type" label={d.name.v} className="wide" />;
    case "record":
      return <FieldRows fields={d.fields} />;
    case "fn":
      return (
        <>
          <div className="line signature"><Signature params={d.params} /><span className="gets">→</span><Slot leaf={d.returns} kind="type" label="result type" /></div>
          <Slot leaf={d.body} kind="expr" label={d.name.v} scope={d.params.map((p) => p.name.v)} className="wide" />
        </>
      );
    case "law":
      return (
        <>
          <Prose leaf={d.title} label={t("title")} className="title" absent={() => void edit(() => [{ from: d.name.s[1], to: d.name.s[1], insert: ' "In plain words"' }])} />
          <Slot leaf={d.body} kind="expr" label={d.name.v} className="wide" />
        </>
      );
    case "decision":
      return (
        <>
          <Prose leaf={d.doc} label="doc" />
          <DecisionTable d={d} />
        </>
      );
    case "machine":
      return (<><Prose leaf={d.doc} label="doc" /><MachineBody m={d} /></>);
    case "adr":
      return <AdrBody d={d} />;
    case "component":
      return <ComponentBody d={d} />;
    case "doc":
      return <Slot leaf={d.text} kind="prose" label="doc" className="wide" />;
    default:
      // Checks and settings are one sentence of source each; edit the sentence.
      return <Slot leaf={{ v: source.slice(...d.span), s: d.span }} kind="decl" label={kindLabel(t, d)} className="wide source" />;
  }
}

function Menu({ d, siblings }: { d: Decl; siblings: Decl[] }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const i = siblings.indexOf(d);
  const name = declName(d)?.v ?? kindLabel(t, d);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    ref.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)")?.focus();
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close);
    };
  }, [open]);
  const act = (label: string, run: () => void, disabled = false) => (
    <button type="button" role="menuitem" disabled={disabled} onClick={() => { setOpen(false); run(); }}>{label}</button>
  );
  const arrows = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = [...ref.current!.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)")];
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
  };
  return (
    <div className="menu" ref={ref}>
      <IconButton name="more" label={t("Actions for {0}", name)} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <div className="menu-list" role="menu" onKeyDown={arrows}>
          {act(t("Show in text"), () => goto(d.span))}
          {act(t("Move up"), () => void edit((x) => swap(x, siblings[i - 1]!.span, d.span)), i <= 0)}
          {act(t("Move down"), () => void edit((x) => swap(x, d.span, siblings[i + 1]!.span)), i < 0 || i >= siblings.length - 1)}
          {act(t("Delete"), () => void edit((x) => [removeLines(x, d.span)]))}
        </div>
      )}
    </div>
  );
}

function AddDeclaration({ into }: { into?: Decl }) {
  const t = useT();
  const items = useApp((s) => s.tree?.doc?.items);
  const add = (tpl: Template) => void edit((text) => {
    const code = tpl.text(uniqueIn(text));
    const spec = specOf(items ?? []);
    if (tpl.top) {
      // Above the spec block, together with the other types.
      const last = (items ?? []).filter((d) => d.kind !== "spec" && d.span[0] < (spec?.span[0] ?? Infinity)).at(-1);
      if (last) return [insertAfter(text, last.span, code)];
      const at = spec?.span[0] ?? text.length;
      return [{ from: at, to: at, insert: `${code}\n\n` }];
    }
    const block = into ?? spec;
    return block ? [insertInside(text, block.span, `\n${code}`)] : [{ from: text.length, to: text.length, insert: `\nspec main {\n${code}\n}\n` }];
  });
  const inReq = new Set(["law", "decision", "machine", "files", "run"]);
  return (
    <div className="add-decl">
      <span>{t("Add declaration")}</span>
      {templates(t).filter((x) => !into || inReq.has(x.id)).map((x) => (
        <button type="button" key={x.id} className="ghost-btn" onClick={() => add(x)}><Icon name="plus" size={12} /> {x.label}</button>
      ))}
    </div>
  );
}

/** Types that fit on the line that names them. */
const SHORT = new Set(["enum", "alias"]);

export const Mark = ({ status, size }: { status: Status | undefined; size?: number }) =>
  status ? <Tombstone status={status} size={size} /> : <span className="no-mark" />;

function Card({ d, siblings, parent }: { d: Decl; siblings: Decl[]; parent?: Decl }) {
  const t = useT();
  const a = useApp((s) => s.tree);
  const check = useApp((s) => s.check);
  const status = declStatus(a, d, check, parent);
  if (d.kind === "spec") {
    return (
      <section className="spec" id={anchor(d)} aria-label={`spec ${d.name.v}`}>
        <header><span className="kind">spec</span><Slot leaf={d.name} kind="ident" label="spec" className="name" onCommit={(v) => void edit(() => [replace(d.name.s, /^[A-Za-z_][\w-]*$/.test(v) ? v : quote(v))], false)} /></header>
        {d.items.map((x) => <Card key={anchor(x)} d={x} siblings={d.items} parent={d} />)}
        <AddDeclaration />
      </section>
    );
  }
  if (d.kind === "req") {
    return (
      <section className="req" id={anchor(d)} aria-label={`req ${d.id?.v ?? ""}`}>
        <header>
          <Mark status={status} size={13} />
          {d.id && <Slot leaf={d.id} kind="ident" label="requirement id" className="name" />}
          <Prose leaf={d.title} label={t("title")} className="title" absent={() => void edit((x) => { const at = d.id?.s[1] ?? d.span[0] + 3; return [{ from: at, to: at, insert: ` ${quote("What must be true")}` }, ...(x ? [] : [])]; })} />
          <Menu d={d} siblings={siblings} />
        </header>
        {d.items.map((x) => <Card key={anchor(x)} d={x} siblings={d.items} parent={d} />)}
        <AddDeclaration into={d} />
      </section>
    );
  }
  const name = declName(d);
  const plain = PLAIN.has(d.kind);
  const inline = plain || SHORT.has(d.kind);
  // The behaviour panel tells a machine's story better than one line can.
  const problems = d.kind === "machine" && a?.diagnostics.some((x) => /^E05[34]/.test(x.code)) ? [] : errorsIn(a, d.span);
  const verdict = d.kind === "machine" ? a?.proof?.machines.find((m) => m.name === d.name.v)?.verdict
    : d.kind === "decision" ? a?.proof?.decisions.find((m) => m.name === d.name.v)?.verdict
    : d.kind === "law" ? a?.proof?.laws.find((m) => m.name === d.name.v)?.verdict : undefined;
  return (
    <article className={`card ${status ?? ""} ${plain ? "plain" : inline ? "short" : ""}`} id={anchor(d)}>
      <header>
        <Mark status={status} />
        {!plain && <span className="kind">{kindLabel(t, d)}</span>}
        {!plain && name && <Slot leaf={name} kind="ident" label={kindLabel(t, d)} className="name" />}
        {d.kind === "adr" && <Slot leaf={d.title} kind="prose" label={t("title")} className="title wide" />}
        {d.kind === "component" && d.title && <Slot leaf={d.title} kind="prose" label={t("title")} className="title wide" />}
        {inline && <Body d={d} />}
        <Menu d={d} siblings={siblings} />
      </header>
      {!inline && <div className="body"><Body d={d} /></div>}
      {problems.map((p, i) => <p className={`problem ${p.severity}`} key={i}>{p.message}{p.secondary ? ` (${p.secondary.label})` : ""}</p>)}
      {verdict && status !== "refuted" && <footer>{verdict}</footer>}
    </article>
  );
}

export function Structure() {
  const t = useT();
  const doc = useApp((s) => s.tree?.doc);
  const live = useApp((s) => s.live);
  const spec = useApp((s) => s.project.spec);
  const title = useApp((s) => s.project.name);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollTo(0, 0);
  }, [spec, title]);
  const failed = live?.syntax === false ? live.diagnostics[0] : undefined;
  if (!doc) {
    return (
      <div className="structure empty" aria-busy={!failed}>
        {failed ? <p className="banner">{failed.message} ({t("Line {0}", failed.line)})</p> : <Skeleton />}
      </div>
    );
  }
  return (
    <div ref={ref} className={`structure ${failed ? "stale" : ""}`} aria-label={`${t("Structure")}: ${spec}`} role="region">
      {failed && (
        <p className="banner" role="status">
          {t("Syntax error on line {0}. The structure shows the last version that parsed.", failed.line)}{" "}
          <button type="button" className="link" onClick={() => goto(failed.span)}>{t("Go to the error")}</button>
        </p>
      )}
      <div className="sheet" inert={!!failed}>
        {doc.items.map((d) => <Card key={anchor(d)} d={d} siblings={doc.items} />)}
        {!specOf(doc.items) && isMeta(get().active) && <AddDeclaration />}
      </div>
    </div>
  );
}

const Skeleton = () => <div className="skeleton" aria-hidden="true">{[70, 45, 90, 60].map((w) => <span key={w} style={{ width: `${w}%` }} />)}</div>;
