import { useEffect, useRef, useState } from "react";
import { mount } from "../editor/cm";
import type { Decl } from "../engine/types";
import { type T, useT } from "../i18n";
import { declName } from "../model/edits";
import { Architecture } from "../panels/Architecture";
import { Behaviour } from "../panels/Behaviour";
import { Problems, useFindings } from "../panels/Problems";
import { Data, Evaluate, Export } from "../panels/Tools";
import { changed, deleteFile, formatFile, goto, languageServer, leaveTour, openFile, openLesson, save, start, stop } from "../state/controller";
import { LESSONS } from "../state/samples";
import { get, isMeta, narrow, type Panel, remember, set, type ViewMode, useApp } from "../state/store";
import { declStatus, type Status, statusText, Tombstone } from "../structure/status";
import { anchor, kindLabel, Mark, Structure } from "../structure/Structure";
import { share, showDecl } from "./actions";
import { Dialogs, NewFile } from "./Dialogs";
import { Icon, IconButton } from "./icons";

const PANELS: [Panel, Parameters<T>[0]][] = [
  ["behaviour", "Behaviour"], ["problems", "Problems"], ["architecture", "Architecture"], ["data", "Data"], ["evaluate", "Evaluate"], ["export", "Export"],
];
const VIEWS: [ViewMode, Parameters<T>[0]][] = [["structure", "Structure"], ["split", "Split"], ["text", "Text"]];

function Verdict() {
  const t = useT();
  const live = useApp((s) => s.live);
  const check = useApp((s) => s.check);
  const busy = useApp((s) => s.busy);
  const engine = useApp((s) => s.engine);
  const findings = useFindings().length;
  if (engine === "loading") return <span className="verdict busy" role="status">{t("Loading the prover")}</span>;
  if (busy) return <span className="verdict busy" role="status">{t("Checking")} <button type="button" className="link" onClick={stop}>{t("Stop")}</button></span>;
  if (!live) return <span className="verdict" />;
  const errors = live.diagnostics.filter((d) => d.severity === "error");
  const p = live.proof;
  const formal = [...(p?.laws ?? []), ...(p?.decisions ?? []), ...(p?.machines ?? [])];
  const status: Status = errors.length
    ? errors.some((d) => d.code.startsWith("E05")) ? "refuted" : "error"
    : check && !check.passed ? "refuted"
    : !formal.length && !check ? "open"
    : formal.every((x) => x.exhaustive) ? "proved" : "bounded";
  const n = errors.length + findings;
  return (
    <button type="button" className={`verdict ${status}`} aria-live="polite" onClick={() => set({ panel: "problems", panelOpen: true })}>
      <Tombstone status={status} size={13} />
      <span>{statusText(t, status)}</span>
      <span className="dim">{n ? `${t("Problems")}: ${n}` : p?.us && status !== "open" ? t("in {0} ms", p.us < 1000 ? "<1" : Math.round(p.us / 1000)) : ""}</span>
    </button>
  );
}

function TopBar({ menu }: { menu(): void }) {
  const t = useT();
  const view = useApp((s) => s.view);
  const lang = useApp((s) => s.lang);
  const theme = useApp((s) => s.theme);
  const name = useApp((s) => s.project.name);
  const next = { system: "light", light: "dark", dark: "system" } as const;
  return (
    <header className="topbar">
      <button type="button" className="icon menu-btn" aria-label={t("Files")} onClick={menu}><Icon name="text" /></button>
      <h1><svg width="18" height="18" viewBox="4 4 24 24" aria-hidden="true"><path d="M4 4h24v24H4zM9 9v14h3V14l4 5 4-5v9h3V9h-3l-4 5.4L12 9z" fillRule="evenodd" /></svg><span>meta-lang IDE</span></h1>
      <span className="project">{name}</span>
      <Verdict />
      <div className="segmented" role="group" aria-label={t("Editor")}>
        {VIEWS.map(([v, label]) => (
          <button type="button" key={v} aria-pressed={view === v} onClick={() => { set({ view: v }); remember("view", v); }}>{t(label)}</button>
        ))}
      </div>
      <button type="button" className="ghost-btn wide-only" onClick={() => set({ palette: "open" })}><Icon name="folder" size={14} /> {t("Open")}</button>
      <button type="button" className="ghost-btn" onClick={() => void share(t)}><Icon name="share" size={14} /> <span className="wide-only">{t("Share")}</span></button>
      <IconButton name="search" label={`${t("Commands")} (⌘K)`} onClick={() => set({ palette: "commands" })} />
      <IconButton name="sun" label={`${t("Theme")}: ${theme}`} onClick={() => { set({ theme: next[theme] }); remember("theme", next[theme]); }} />
      <button type="button" className="icon lang" aria-label={t("Language")} title={t("Language")} onClick={() => { const l = lang === "ja" ? "en" : "ja"; set({ lang: l }); remember("lang", l); }}>{lang === "ja" ? "EN" : "あ"}</button>
    </header>
  );
}

function OutlineItem({ d, parent }: { d: Decl; parent?: Decl }) {
  const t = useT();
  const a = useApp((s) => s.tree);
  const check = useApp((s) => s.check);
  const nested = d.kind === "spec" || d.kind === "req" ? d.items : [];
  const name = declName(d)?.v;
  // Checks have no name, so their own first line tells them apart.
  const line = useApp((s) => (name ? "" : (s.treeText.slice(...d.span).split("\n")[0] ?? "")));
  return (
    <li>
      <button type="button" onClick={() => showDecl(d)} title={kindLabel(t, d)}>
        <Mark status={declStatus(a, d, check, parent)} size={9} />
        {name ? <span>{name}</span> : <span className="dim">{line}</span>}
      </button>
      {nested.length > 0 && <ul>{nested.map((x) => <OutlineItem key={anchor(x)} d={x} parent={d} />)}</ul>}
    </li>
  );
}

function Sidebar({ open, close }: { open: boolean; close(): void }) {
  const t = useT();
  const files = useApp((s) => s.project.files);
  const active = useApp((s) => s.active);
  const unsaved = useApp((s) => s.unsaved);
  const folder = useApp((s) => s.folder);
  const doc = useApp((s) => s.tree?.doc);
  const [adding, setAdding] = useState(false);
  const [doomed, setDoomed] = useState<string>();
  const names = Object.keys(files).sort((a, b) => Number(isMeta(b)) - Number(isMeta(a)) || a.localeCompare(b));
  const specs = names.filter(isMeta).length;
  return (
    <nav className={`sidebar ${open ? "open" : ""}`} aria-label={t("Files")} onClick={(e) => narrow() && (e.target as Element).closest("li button") && close()}>
      <div className="side-head"><h2>{t("Files")}</h2><IconButton name="plus" label={t("New file")} onClick={() => setAdding(true)} /></div>
      {adding && <NewFile done={() => setAdding(false)} />}
      <ul className="files">
        {names.slice(0, 400).map((f) => {
          const cut = f.lastIndexOf("/") + 1;
          return (
            <li key={f}>
              <button type="button" aria-current={f === active ? "true" : undefined} aria-label={f} onClick={() => openFile(f)} title={f}>
                <span className="dir">{f.slice(0, cut)}</span><span className="base">{f.slice(cut)}</span>{folder && unsaved.includes(f) && <span className="dot" aria-label="unsaved" />}
              </button>
              {(!isMeta(f) || specs > 1) && !folder && (
                doomed === f
                  ? <button type="button" className="sure" autoFocus onBlur={() => setDoomed(undefined)} onClick={() => { setDoomed(undefined); deleteFile(f); }}>{t("Delete")}</button>
                  : <button type="button" className="mini drop" aria-label={t("Remove {0}", f)} title={t("Remove {0}", f)} onClick={() => setDoomed(f)}><Icon name="close" size={11} /></button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="side-head"><h2>{t("Outline")}</h2></div>
      <ul className="outline">{doc?.items.map((d) => <OutlineItem key={anchor(d)} d={d} />)}</ul>
      <div className="side-foot">
        <button type="button" className="ghost-btn" onClick={() => { close(); set({ palette: "open" }); }}>{t("Examples")}</button>
        <a className="ghost-btn" href="https://github.com/karamage/meta-lang-ide">GitHub</a>
      </div>
    </nav>
  );
}

function Tour() {
  const t = useT();
  const tour = useApp((s) => s.tour);
  const ja = useApp((s) => (s.lang === "ja" ? 1 : 0));
  const solved = useApp((s) => s.solved);
  const live = useApp((s) => s.live);
  const check = useApp((s) => s.check);
  const [hint, setHint] = useState<number>();
  if (tour === undefined) return null;
  const l = LESSONS[tour]!;
  const clean = !!live?.syntax && !live.diagnostics.some((d) => d.severity === "error") && (l.code !== "check" || !!check?.passed);
  const last = tour === LESSONS.length - 1;
  return (
    <aside className={`tour ${clean ? "solved" : ""}`} aria-label={t("Tour")}>
      <div className="tour-steps">
        {LESSONS.map((x, i) => (
          <button type="button" key={x.id} aria-label={`${t("Step {0} of {1}", i + 1, LESSONS.length)}: ${x.title[ja]}`} aria-current={i === tour ? "step" : undefined} className={solved.includes(x.id) ? "done" : ""} onClick={() => { setHint(undefined); openLesson(i); }} />
        ))}
      </div>
      <div className="tour-text" role="status">
        <h2>{l.title[ja]}</h2>
        <p>{clean ? l.moral[ja] : hint === tour ? l.hint[ja] : l.story[ja]}</p>
      </div>
      <div className="tour-actions">
        {!clean && hint !== tour && <button type="button" className="ghost-btn" onClick={() => setHint(tour)}>{t("Hint")}</button>}
        {clean && !last && <button type="button" className="fix" onClick={() => { setHint(undefined); openLesson(tour + 1); }}>{t("Next")}</button>}
        {clean && last && <button type="button" className="fix" onClick={() => { leaveTour(); set({ palette: "open" }); }}>{t("Finish")}</button>}
        <IconButton name="close" label={t("Skip the tour")} onClick={leaveTour} />
      </div>
    </aside>
  );
}

function Dock() {
  const t = useT();
  const panel = useApp((s) => s.panel);
  const open = useApp((s) => s.panelOpen);
  const view = useApp((s) => s.view);
  const count = useApp((s) => s.live?.diagnostics.length ?? 0) + useFindings().length;
  const [height, setHeight] = useState(() => Math.round(window.innerHeight * 0.42));
  const resize = (y: number) => setHeight(Math.min(window.innerHeight - 180, Math.max(120, window.innerHeight - y)));
  const Shown = { behaviour: Behaviour, problems: Problems, architecture: Architecture, data: Data, evaluate: Evaluate, export: Export }[panel];
  const keys = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const i = PANELS.findIndex(([p]) => p === panel);
    const next = PANELS[(i + (e.key === "ArrowRight" ? 1 : PANELS.length - 1)) % PANELS.length]![0];
    set({ panel: next, panelOpen: true });
    requestAnimationFrame(() => document.getElementById(`tab-${next}`)?.focus());
  };
  return (
    <section className={`dock ${open ? "open" : ""}`} style={{ "--dock": `${height}px` } as React.CSSProperties}>
      {open && (
        <div
          className="splitter"
          role="separator"
          aria-orientation="horizontal"
          aria-label={t("Behaviour")}
          aria-valuenow={height}
          tabIndex={0}
          onKeyDown={(e) => (e.key === "ArrowUp" || e.key === "ArrowDown") && resize(window.innerHeight - height + (e.key === "ArrowUp" ? -24 : 24))}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && resize(e.clientY)}
        />
      )}
      <div className="tabs">
        <div className="pane-tabs">
          {(["structure", "text"] as const).map((v) => (
            <button type="button" key={v} aria-pressed={!open && (view === v || (v === "structure" && view === "split"))} onClick={() => set({ view: v, panelOpen: false })}>{t(v === "structure" ? "Structure" : "Text")}</button>
          ))}
        </div>
        <div role="tablist" aria-label={t("Behaviour")} onKeyDown={keys}>
          {PANELS.map(([p, label]) => (
            <button type="button" role="tab" key={p} id={`tab-${p}`} aria-selected={open && panel === p} aria-controls={open && panel === p ? "panel" : undefined} tabIndex={panel === p ? 0 : -1} onClick={() => set({ panel: p, panelOpen: narrow() || !(open && panel === p) })}>
              {t(label)}{p === "problems" && count > 0 && <span className="count">{count}</span>}
            </button>
          ))}
        </div>
        <span className="right wide-only"><IconButton name={open ? "down" : "up"} label={open ? t("Close") : t("Open")} onClick={() => set({ panelOpen: !open })} /></span>
      </div>
      {open && <div className="panel" id="panel" role="tabpanel" aria-labelledby={`tab-${panel}`}><Shown /></div>}
    </section>
  );
}

function Editor() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const off = mount(ref.current!, { changed, ask: languageServer, goto });
    void start();
    return off;
  }, []);
  return <div className="editor" ref={ref} />;
}

export function App() {
  const t = useT();
  const view = useApp((s) => s.view);
  const active = useApp((s) => s.active);
  const theme = useApp((s) => s.theme);
  const lang = useApp((s) => s.lang);
  const toast = useApp((s) => s.toast);
  const error = useApp((s) => s.engineError);
  const name = useApp((s) => s.project.name);
  const panelOpen = useApp((s) => s.panelOpen);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (theme === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = name ? `${name} – meta-lang IDE` : "meta-lang IDE";
  }, [lang, name]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") set({ palette: get().palette ? undefined : "commands" });
      else if (mod && e.key.toLowerCase() === "s") void save();
      else if (e.shiftKey && e.altKey && e.code === "KeyF") void formatFile();
      else return;
      e.preventDefault();
    };
    // Edits to a folder live only in this tab until they are saved.
    const leave = (e: BeforeUnloadEvent) => get().folder && get().unsaved.length && e.preventDefault();
    window.addEventListener("keydown", keys);
    window.addEventListener("beforeunload", leave);
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("beforeunload", leave);
    };
  }, []);
  // A source file has no structure, so it always gets the text pane.
  const shown = view === "structure" && !isMeta(active) && active ? "text" : view;
  return (
    <div className="app">
      <TopBar menu={() => setMenu(!menu)} />
      <Sidebar open={menu} close={() => setMenu(false)} />
      {menu && <button type="button" className="scrim" aria-label={t("Close")} onClick={() => setMenu(false)} />}
      <main className={panelOpen ? "with-panel" : ""}>
        <Tour />
        {error && <p className="banner" role="alert">{error}</p>}
        <div className={`panes ${shown}`}>
          <Structure />
          <Editor />
        </div>
        <Dock />
      </main>
      <Dialogs />
      {toast && <div className={`toast ${toast.bad ? "bad" : ""}`} role="status">{toast.text}</div>}
    </div>
  );
}
