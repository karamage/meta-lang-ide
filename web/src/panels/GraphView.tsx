import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { IconButton } from "../app/icons";
import type { Graph } from "../engine/types";
import { useT } from "../i18n";
import { around, curve, edgeLabel, layout, NEAR, view } from "../model/graph";

interface Props {
  graph: Graph;
  by: string;
  /** States of the behaviour being shown, in order. */
  path: string[];
  at: number;
  broken: boolean;
  onPick(state: number): void;
}
interface Camera {
  x: number;
  y: number;
  k: number;
}

/** Offset that shows `focus` as centrally as possible without leaving empty space beside the graph. */
const offset = (length: number, k: number, view: number, focus: number) =>
  length * k <= view ? (view - length * k) / 2 : clamp(view / 2 - focus * k, view - length * k, 0);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function GraphView({ graph, by, path, at, broken, onPick }: Props) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, k: 1 });
  const drag = useRef<{ x: number; y: number; cam: Camera; moved: boolean } | undefined>(undefined);
  const near = by === NEAR ? path.join("\n") : "";
  const placed = useMemo(() => {
    const draw = () => view(graph, by, by === NEAR ? around(graph, near.split("\n")) : undefined);
    const v = draw();
    const wide = layout(v, "LR");
    // A long thin strip wastes the pane; turn it when it would fit better upright.
    return wide.width > wide.height * 6 && v.nodes.length > 8 ? layout(draw(), "TB") : wide;
  }, [graph, by, near]);

  const nodeOf = useMemo(() => {
    const byState = new Map<number, string>();
    for (const n of placed.nodes) for (const s of n.states) byState.set(s, n.id);
    const index = new Map(graph.states.map((s, i) => [s, i]));
    return (state: string | undefined) => byState.get(index.get(state ?? "") ?? -1);
  }, [placed, graph]);

  const walk = path.map(nodeOf);
  const here = walk[at];
  const done = new Set(walk.slice(0, at + 1));
  const taken = new Set(walk.slice(1, at + 1).map((n, i) => `${walk[i]}\0${n}`));
  const lastEdge = at > 0 ? `${walk[at - 1]}\0${walk[at]}` : "";

  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = () => {
    if (!size.w) return;
    const whole = Math.min(size.w / placed.width, size.h / placed.height);
    const k = clamp(whole, 0.85, 1.15);
    const c = placed.at.get(here ?? placed.nodes[0]?.id ?? "");
    setCam({ k, x: offset(placed.width, k, size.w, c?.x ?? 0), y: offset(placed.height, k, size.h, c?.y ?? 0) });
  };
  // Refit for a new graph or pane size, not on every step of a behaviour.
  useEffect(fit, [placed, size.w, size.h]);

  // Keep the current state in sight.
  useEffect(() => {
    const p = placed.at.get(here ?? "");
    if (!p || !size.w) return;
    setCam((c) => {
      const x = p.x * c.k + c.x;
      const y = p.y * c.k + c.y;
      const [w, h] = [(p.w * c.k) / 2, (p.h * c.k) / 2];
      if (x - w >= 0 && x + w <= size.w && y - h >= 0 && y + h <= size.h) return c;
      return { ...c, x: offset(placed.width, c.k, size.w, p.x), y: offset(placed.height, c.k, size.h, p.y) };
    });
  }, [here, placed, size.w, size.h]);

  const zoom = (f: number, px = size.w / 2, py = size.h / 2) =>
    setCam((c) => {
      const k = clamp(c.k * f, 0.15, 3);
      return { k, x: px - ((px - c.x) * k) / c.k, y: py - ((py - c.y) * k) / c.k };
    });
  // React attaches wheel listeners as passive, which cannot stop the page from zooming.
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY * 0.008), e.clientX - r.left, e.clientY - r.top);
      else setCam((c) => ({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY }));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  return (
    <div className="graph" ref={box}>
      <svg
        role="img"
        aria-label={`${t("Every state")}: ${placed.nodes.length}`}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, cam, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const [dx, dy] = [e.clientX - d.x, e.clientY - d.y];
          if (!d.moved && Math.hypot(dx, dy) < 4) return;
          if (!d.moved) e.currentTarget.setPointerCapture(e.pointerId);
          d.moved = true;
          setCam({ ...d.cam, x: d.cam.x + dx, y: d.cam.y + dy });
        }}
        onPointerUp={() => {
          drag.current = undefined;
        }}
        onPointerCancel={() => {
          drag.current = undefined;
        }}
      >
        <defs>
          {["", "on", "hot"].map((c) => (
            <marker key={c} id={`arrow${c}`} className={`arrow ${c}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0.6L7.5 4L0 7.4z" />
            </marker>
          ))}
        </defs>
        <g transform={`translate(${cam.x},${cam.y}) scale(${cam.k})`}>
          {placed.paths.map(({ edge, points }) => {
            const key = `${edge.from}\0${edge.to}`;
            const cls = key === lastEdge && broken ? "hot" : taken.has(key) ? "on" : "";
            const mid = points[Math.floor(points.length / 2)];
            return (
              <g key={key} className={`edge ${cls}`}>
                <path d={curve(points)} markerEnd={`url(#arrow${cls})`} />
                {mid && (placed.edges.length <= 60 || cls) && (
                  <text x={mid.x} y={mid.y + 3.5}>
                    <title>{edge.labels.join("\n")}</title>
                    {edgeLabel(edge)}
                  </text>
                )}
              </g>
            );
          })}
          {placed.nodes.map((n) => {
            const p = placed.at.get(n.id)!;
            const now = n.id === here;
            return (
              <g
                key={n.id}
                className={`node ${now ? (broken ? "hot" : "now") : done.has(n.id) ? "on" : ""} ${n.terminal ? "terminal" : ""}`}
                transform={`translate(${p.x - p.w / 2},${p.y - p.h / 2})`}
                onClick={() => !drag.current?.moved && onPick(n.states[0]!)}
              >
                <title>{n.states.length === 1 ? graph.states[n.states[0]!] : `${n.title}: ${n.states.length}`}</title>
                <rect width={p.w} height={p.h} rx="4" />
                {n.initial && <path className="initial" d={`M-9 ${p.h / 2 - 5}l6 5l-6 5z`} />}
                {n.terminal && <rect className="inner" x="3" y="3" width={p.w - 6} height={p.h - 6} rx="2" />}
                <text x={p.w / 2} y="17" className="node-title">{n.title}</text>
                {n.lines.map((l, i) => <text key={i} x={p.w / 2} y={33 + i * 15} className="node-line">{l}</text>)}
              </g>
            );
          })}
        </g>
      </svg>
      <div className="graph-tools">
        <IconButton name="minus" label={t("Zoom out")} onClick={() => zoom(1 / 1.25)} />
        <IconButton name="plus" label={t("Zoom in")} onClick={() => zoom(1.25)} />
        <IconButton name="fit" label={t("Fit")} onClick={fit} />
      </div>
    </div>
  );
}
