import dagre from "@dagrejs/dagre";
import { useEffect, useMemo, useState } from "react";
import type { Component, Edge } from "../engine/types";
import { useT } from "../i18n";
import { curve } from "../model/graph";
import { walk } from "../model/edits";
import { ask } from "../state/controller";
import { isMeta, useApp } from "../state/store";
import { FindingList } from "./Problems";

type Kind = "uses" | "forbids" | "imports" | "broken";
interface Link {
  from: string;
  to: string;
  kind: Kind;
}

function place(cs: Component[], links: Link[]) {
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: "TB", nodesep: 40, ranksep: 54, marginx: 14, marginy: 14 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const c of cs) {
    const owns = c.owns?.map((o) => ("v" in o ? o.v : o.code.v)).join(", ") ?? "";
    const chars = Math.max(c.id.v.length * 1.1, (c.title?.v.length ?? 0) * 0.95, Math.min(owns.length, 32) * 0.97, 8);
    g.setNode(c.id.v, { width: Math.min(chars, 34) * 7.4 + 26, height: 60 });
  }
  for (const l of links) if (g.hasNode(l.from) && g.hasNode(l.to)) g.setEdge(l.from, l.to, {}, l.kind);
  dagre.layout(g);
  const size = g.graph() as { width: number; height: number };
  return {
    width: size.width,
    height: size.height,
    node: (id: string) => g.node(id) as { x: number; y: number; width: number; height: number },
    path: (l: Link) => curve((g.edge(l.from, l.to, l.kind) as { points: { x: number; y: number }[] }).points),
  };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function Contract() {
  const t = useT();
  const files = useApp((s) => s.project.files);
  const spec = useApp((s) => s.project.spec);
  const tree = useApp((s) => s.tree);
  const [file, setFile] = useState("");
  const [text, setText] = useState("");
  const sources = Object.keys(files).filter((f) => !isMeta(f));
  useEffect(() => {
    let stale = false;
    if (!file || !(file in files)) return setText("");
    ask<{ markdown: string }>("contract", { file }).then((r) => !stale && setText(r.markdown), (e: Error) => !stale && setText(e.message));
    return () => {
      stale = true;
    };
  }, [file, spec, tree]);
  if (!sources.length) return null;
  return (
    <section>
      <h3>{t("Edit contract")}</h3>
      <p className="dim">{t("Pick a source file to see what an agent may change in it.")}</p>
      <select aria-label={t("Edit contract")} value={file} onChange={(e) => setFile(e.target.value)}>
        <option value="">—</option>
        {sources.map((f) => <option key={f}>{f}</option>)}
      </select>
      {text && <pre className="contract">{text}</pre>}
    </section>
  );
}

export function Architecture() {
  const t = useT();
  const tree = useApp((s) => s.tree);
  const check = useApp((s) => s.check);
  const cs = useMemo(() => [...walk(tree?.doc?.items ?? [])].filter((d): d is Component => d.kind === "component"), [tree]);
  const links = useMemo(() => {
    const out: Link[] = [];
    const has = (from: string, to: string) => out.some((l) => l.from === from && l.to === to);
    const bad = check?.reconcile.failing_forbids ?? [];
    for (const e of bad) out.push({ from: e.from, to: e.to, kind: "broken" });
    for (const c of cs) {
      for (const f of c.forbids ?? []) for (const x of f.targets) if (!has(c.id.v, x.v)) out.push({ from: c.id.v, to: x.v, kind: "forbids" });
      for (const u of c.uses ?? []) if (!has(c.id.v, u.v)) out.push({ from: c.id.v, to: u.v, kind: "uses" });
    }
    for (const e of [...(check?.reconcile.agreements ?? []), ...(check?.reconcile.divergences ?? [])] as Edge[]) {
      if (!has(e.from, e.to)) out.push({ from: e.from, to: e.to, kind: "imports" });
    }
    return out;
  }, [cs, check]);
  const map = useMemo(() => (cs.length ? place(cs, links) : undefined), [cs, links]);
  if (!map) {
    return (
      <div className="blank">
        <p>{t("No components yet")}</p>
        <p className="dim">{t("Add a component to draw the boundaries of your system.")}</p>
      </div>
    );
  }
  const label: Record<Kind, string> = { uses: t("uses"), forbids: t("must not use"), imports: t("imports in code"), broken: t("breaks here") };
  return (
    <div className="arch">
      <figure>
        <svg viewBox={`0 0 ${map.width} ${map.height}`} style={{ maxWidth: map.width * 1.15 }} role="img" aria-label={links.map((l) => `${l.from} ${label[l.kind]} ${l.to}`).join("; ")}>
          <defs>
            {(["uses", "imports", "broken"] as const).map((k) => (
              <marker key={k} id={`a-${k}`} className={`arrow ${k}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0.6L7.5 4L0 7.4z" /></marker>
            ))}
            <marker id="a-forbids" className="arrow forbids" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="9" markerHeight="9" orient="auto"><path d="M6 0.5V7.5" /></marker>
          </defs>
          {links.filter((l) => map.node(l.from) && map.node(l.to)).map((l) => (
            <path key={`${l.from}-${l.to}-${l.kind}`} className={`link-${l.kind}`} d={map.path(l)} markerEnd={`url(#a-${l.kind})`}><title>{`${l.from} ${label[l.kind]} ${l.to}`}</title></path>
          ))}
          {cs.map((c) => {
            const n = map.node(c.id.v);
            const owns = c.owns?.map((o) => ("v" in o ? o.v : o.code.v)).join(", ") ?? (c.external ? "external" : "");
            return (
              <g key={c.id.v} transform={`translate(${n.x - n.width / 2},${n.y - n.height / 2})`} className={`comp ${c.external ? "external" : ""}`}>
                <title>{[c.id.v, c.title?.v, owns].filter(Boolean).join("\n")}</title>
                <rect width={n.width} height={n.height} rx="4" />
                <text x="12" y="20" className="node-title">{c.id.v}</text>
                <text x="12" y="36">{clip(c.title?.v ?? "", 34)}</text>
                <text x="12" y="51" className="node-line">{clip(owns, 32)}</text>
              </g>
            );
          })}
        </svg>
        <figcaption>
          {(Object.keys(label) as Kind[]).filter((k) => links.some((l) => l.kind === k)).map((k) => (
            <span key={k}><svg width="26" height="8" aria-hidden="true"><path className={`link-${k}`} d="M1 4H25" /></svg>{label[k]}</span>
          ))}
        </figcaption>
      </figure>
      <div className="arch-side">
        {check && (
          <section>
            <h3>{t("Repository checks")}: <span className={check.passed ? "good" : "hot"}>{check.passed ? t("passed") : t("failed")}</span></h3>
            {!check.passed && <ul className="problems"><FindingList /></ul>}
          </section>
        )}
        <Contract />
      </div>
    </div>
  );
}
