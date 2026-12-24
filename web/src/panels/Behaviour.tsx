import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, IconButton } from "../app/icons";
import type { Graph, TraceReport } from "../engine/types";
import { type T, useT } from "../i18n";
import { ALL, defaultGrouping, groupings, NEAR } from "../model/graph";
import { changedFields, type Frame, parseCounterexample, parseState } from "../model/trace";
import { ask, machineOf, showCounterexample } from "../state/controller";
import { get, type Run, set, toast, useApp } from "../state/store";
import { Tombstone } from "../structure/status";
import { GraphView } from "./GraphView";

interface Move {
  action: string;
  state: string;
}

/** Moves out of a state, read from the graph when it has them all. */
function movesFrom(g: Graph | null | undefined, state: string | undefined): Move[] | undefined {
  const i = g && state !== undefined ? g.states.indexOf(state) : -1;
  if (!g || i < 0) return undefined;
  return g.edges.filter((e) => e[0] === i).map(([, to, action]) => ({ action, state: g.states[to]! }));
}

function useMoves(machine: string | undefined, run: Run | undefined, graph: Graph | null | undefined) {
  const [moves, setMoves] = useState<Move[]>([]);
  const [problem, setProblem] = useState<string>();
  const live = useApp((s) => s.tree);
  const steps = useMemo(() => (run?.frames.slice(1, run.at + 1) ?? []).map((f) => f.action!), [run]);
  useEffect(() => {
    if (!machine) return;
    let stale = false;
    const known = movesFrom(graph, run?.frames[run.at]?.state);
    setProblem(undefined);
    if (known) {
      setMoves(known);
      return;
    }
    // Too many states to have a graph, so ask the compiler to replay the run.
    ask<TraceReport>("trace", { machine, steps }).then(
      (r) => {
        if (stale) return;
        setMoves(r.extensions.map((x) => ({ action: x.path[0]!, state: x.state })));
        if (r.violation) setProblem(r.violation.message);
        if (!run) set({ run: { machine, source: "manual", at: 0, frames: [{ state: r.init }] } });
      },
      () => !stale && setMoves([]),
    );
    return () => {
      stale = true;
    };
  }, [machine, steps, graph, live]);
  return { moves, problem };
}

export function StateTable({ frame, before }: { frame: Frame; before: Frame | undefined }) {
  const { fields, threads } = parseState(frame.state);
  const changed = changedFields(before?.state, frame.state);
  const old = new Map(before ? parseState(before.state).fields : []);
  return (
    <table className="state">
      <tbody>
        {fields.map(([k, v]) => (
          <tr key={k} className={changed.has(k) ? "changed" : ""}>
            <th scope="row">{k}</th>
            <td>
              {changed.has(k) && <><del>{old.get(k)}</del> <span aria-hidden="true">→</span> </>}
              {v}
            </td>
          </tr>
        ))}
        {threads.map((x) => <tr key={x} className="thread"><th scope="row">‖</th><td>{x}</td></tr>)}
      </tbody>
    </table>
  );
}

const tagText = (t: T, tag: string | undefined) => (!tag || tag === "init" ? undefined : /broken|violat|deadlock|stuck/i.test(tag) ? t("breaks here") : tag);

export function Behaviour() {
  const t = useT();
  const machine = useApp((s) => s.machine);
  const analysis = useApp((s) => s.tree);
  const run = useApp((s) => s.run);
  const machines = analysis?.proof?.machines ?? [];
  const proof = machines.find((m) => m.name === machine);
  const graph = proof?.graph;
  const failure = analysis?.diagnostics.find((d) => d.severity === "error" && machineOf(d) === machine && parseCounterexample(d));
  const [by, setBy] = useState<Record<string, string>>({});
  const [playing, setPlaying] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const { moves, problem } = useMoves(machine, run, graph);

  // Every machine opens at its initial state, ready to be stepped.
  useEffect(() => {
    if (!run && machine && graph) set({ run: { machine, source: "manual", at: 0, frames: [{ state: graph.states[0]! }] } });
  }, [run, machine, graph]);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const r = get().run;
      if (!r || r.at >= r.frames.length - 1) setPlaying(false);
      else set({ run: { ...r, at: r.at + 1 } });
    }, 900);
    return () => clearInterval(id);
  }, [playing]);
  useEffect(() => {
    list.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
  }, [run?.at, run?.frames.length]);

  if (!machines.length) {
    return (
      <div className="blank">
        <p>{t("No state machine in this file")}</p>
        <p className="dim">{t("Add one from the structure view to explore its behaviour here.")}</p>
      </div>
    );
  }
  const frame = run?.frames[run.at];
  const last = run ? run.at === run.frames.length - 1 : false;
  const counter = run?.source === "counterexample";
  const go = (at: number) => run && at >= 0 && at < run.frames.length && set({ run: { ...run, at } });
  const step = (m: Move) => {
    if (!run) return;
    setPlaying(false);
    const next = run.frames[run.at + 1];
    // Following the known path keeps it; anything else starts a new branch.
    if (next?.action === m.action && next.state === m.state) return go(run.at + 1);
    const frames = [...run.frames.slice(0, run.at + 1), { action: m.action, state: m.state }];
    set({ run: { machine: run.machine, source: "manual", frames, at: frames.length - 1 } });
  };
  const restart = () => {
    setPlaying(false);
    if (run) set({ run: { machine: run.machine, source: "manual", at: 0, frames: [run.frames[0]!] } });
  };
  const play = () => {
    if (run && last) go(0);
    setPlaying(!playing);
  };
  const random = async () => {
    if (!run) return;
    const frames = run.frames.slice(0, run.at + 1);
    let next: Move[] | undefined = moves;
    for (let i = 0; i < 12 && next?.length; i++) {
      const m = next[Math.floor(Math.random() * next.length)]!;
      frames.push(m);
      next = movesFrom(graph, m.state);
    }
    set({ run: { machine: run.machine, source: "manual", frames, at: run.at } });
    if (frames.length > run.at + 1) setPlaying(true);
  };
  const pickState = (i: number) => {
    if (!graph || !run) return;
    // Walk the shortest way there.
    const from = new Map<number, [number, string]>();
    const queue = [0];
    for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
      for (const [a, b, label] of graph.edges) {
        if (a === n && b !== 0 && !from.has(b)) {
          from.set(b, [a, label]);
          queue.push(b);
        }
      }
    }
    const frames: Frame[] = [];
    for (let n = i; ; ) {
      const f = from.get(n);
      frames.unshift({ state: graph.states[n]!, ...(f ? { action: f[1] } : {}) });
      if (!f) break;
      n = f[0];
    }
    if (frames[0]!.state !== graph.states[0]) return toast(t("No moves from here"), true);
    set({ run: { machine: run.machine, source: "manual", frames, at: frames.length - 1 } });
  };
  const options = graph ? groupings(graph) : [];
  const grouping = graph ? (by[machine!] ?? defaultGrouping(graph)) : ALL;

  return (
    <div className="behaviour">
      <div className="stage">
        <div className="stage-bar">
          {machines.length > 1 ? (
            <select aria-label={t("State machine")} value={machine} onChange={(e) => { setPlaying(false); set({ machine: e.target.value, run: undefined }); }}>
              {machines.map((m) => <option key={m.name}>{m.name}</option>)}
            </select>
          ) : <strong>{machine}</strong>}
          <Tombstone status={failure ? "refuted" : proof?.proved ? (proof.exhaustive ? "proved" : "bounded") : "error"} />
          <span className="dim">{proof?.verdict ?? (graph ? t("{0} states", graph.states.length) : "")}</span>
          {graph && graph.states.length > 8 && (
            <select className="right" aria-label={t("Group states")} value={grouping} onChange={(e) => setBy({ ...by, [machine!]: e.target.value })}>
              <option value={NEAR}>{t("Around this run")}</option>
              <option value={ALL}>{t("Every state")}</option>
              {options.map((o) => <option key={o} value={o}>{t("by {0}", o)}</option>)}
            </select>
          )}
        </div>
        {graph ? (
          <GraphView graph={graph} by={grouping} path={run?.frames.map((f) => f.state) ?? []} at={run?.at ?? 0} broken={counter && last} onPick={pickState} />
        ) : (
          <div className="blank"><p className="dim">{t("The state space is too large to draw. Step through it on the right.")}</p></div>
        )}
      </div>

      <div className="stepper">
        <div className="controls">
          <IconButton name="restart" label={t("Restart")} onClick={restart} />
          <IconButton name="prev" label={t("Previous step")} disabled={!run || run.at === 0} onClick={() => go(run!.at - 1)} />
          <button type="button" className="play" aria-label={playing ? t("Pause") : t("Play")} title={playing ? t("Pause") : t("Play")} disabled={!run || run.frames.length < 2} onClick={play}>
            <Icon name={playing ? "pause" : "play"} />
          </button>
          <IconButton name="next" label={t("Next step")} disabled={!run || last} onClick={() => go(run!.at + 1)} />
          <IconButton name="dice" label={t("Random walk")} disabled={!moves.length} onClick={() => void random()} />
          <span className={`run-kind ${counter ? "hot" : ""}`}>{counter ? t("Counterexample") : t("Your run")}</span>
          {failure && !counter && <button type="button" className="link" onClick={() => showCounterexample(failure)}>{t("Show trace")}</button>}
        </div>
        <div className="stepper-body">
          <ol className="timeline" ref={list}>
            {run?.frames.map((f, i) => (
              <li key={i} className={i === run.frames.length - 1 && counter ? "hot" : i > run.at ? "ahead" : ""}>
                <button type="button" aria-current={i === run.at ? "step" : undefined} onClick={() => { setPlaying(false); go(i); }}>
                  <code>{f.action ?? t("start")}</code>
                  {i > 0 && <span className="delta">{[...changedFields(run.frames[i - 1]!.state, f.state)].map((k) => `${k} ${new Map(parseState(f.state).fields).get(k)}`).join(", ")}</span>}
                  {tagText(t, f.tag) && <span className="tag">{tagText(t, f.tag)}</span>}
                </button>
              </li>
            ))}
            {run?.forever && <li className="forever">↻ {run.forever}</li>}
          </ol>
          <div className="now" aria-live="polite">
            {frame && <StateTable frame={frame} before={run!.frames[run!.at - 1]} />}
            {failure && counter && last && <p className="problem error">{failure.message}</p>}
            {problem && <p className="problem error">{problem}</p>}
            <h3>{t("Possible moves")}</h3>
            {moves.length ? (
              <div className="moves">{moves.map((m, i) => <button type="button" key={i} onClick={() => step(m)}><code>{m.action}</code></button>)}</div>
            ) : <p className="dim">{t("No moves from here")}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
