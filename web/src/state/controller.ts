import type { Analysis, CheckResult, Diag, Pos } from "../engine/types";
import { Engine, Interrupted } from "../engine/client";
import * as cm from "../editor/cm";
import { applyEdits, type Edit, rename as renameEdits } from "../model/edits";
import { parseCounterexample } from "../model/trace";
import { BLANK, LESSONS, type Sample } from "./samples";
import { fetchGitHub, MAX_LINK, pack, parseGitHub, unpack } from "./share";
import { get, isMeta, keepProject, narrow, type Project, remember, saved, set, toast } from "./store";
import wasmUrl from "../engine/core.wasm?url";

let engine: Engine | undefined;
let timer: ReturnType<typeof setTimeout>;
let round = 0;
/** The project restored at start, which replaces nothing. */
let resumed: Project | undefined;

export async function start() {
  const booting = firstProject().then((p) => openProject(p));
  try {
    engine = await Engine.load(wasmUrl);
    await booting;
    set({ engine: "ready" });
    await analyse();
  } catch (e) {
    set({ engine: "failed", engineError: String((e as Error).message ?? e) });
  }
}

async function firstProject(): Promise<Project> {
  const hash = new URLSearchParams(location.hash.slice(1));
  const gh = new URLSearchParams(location.search).get("gh");
  try {
    const shared = hash.get("s");
    if (shared) return await unpack(shared);
    if (gh) {
      const ref = parseGitHub(gh);
      if (!ref) throw new Error("that is not a link to a .meta file on GitHub");
      return await fetchGitHub(ref);
    }
  } catch (e) {
    toast((e as Error).message, true);
  }
  const kept = saved<Project | null>("project", null);
  if (kept?.files?.[kept.spec] !== undefined) return (resumed = kept);
  enterLesson(0);
  return lessonProject(0);
}

export function openProject(project: Project) {
  engine?.interrupt();
  cm.reset();
  set({
    project, active: project.spec, live: undefined, tree: undefined, check: undefined, machine: undefined, run: undefined,
    folder: undefined, unsaved: [],
  });
  cm.open(project.spec);
  if (get().tour === undefined) keepProject(project, project !== resumed);
  void analyse();
}

const lessonProject = (i: number): Project => ({ ...LESSONS[i]!.load(), name: LESSONS[i]!.title[get().lang === "ja" ? 1 : 0] });

function enterLesson(i: number) {
  const { panel } = LESSONS[i]!;
  // A broken table explains itself in place; only the other lessons need a panel.
  set({ tour: i, panel, panelOpen: panel !== "problems", ...(narrow() ? { view: "structure" as const } : {}) });
}
export function openLesson(i: number) {
  enterLesson(i);
  openProject(lessonProject(i));
}
export function openSample(s: Sample) {
  set({ tour: undefined, panel: s.panel ?? "behaviour", panelOpen: !narrow() });
  openProject(s.load());
}
export function leaveTour() {
  set({ tour: undefined });
  keepProject(get().project, true);
}

export function openFile(path: string) {
  const { project, view } = get();
  if (!(path in project.files)) return;
  cm.open(path);
  if (isMeta(path) && path !== project.spec) {
    set({ active: path, project: { ...project, spec: path }, tree: undefined, live: undefined, run: undefined, machine: undefined });
    void analyse();
  } else {
    // Only specs have a structure, so a source file needs the text pane.
    set({ active: path, view: !isMeta(path) && view === "structure" ? "text" : view, ...(narrow() ? { panelOpen: false } : {}) });
    if (isMeta(path) && get().live) cm.showDiagnostics(get().live!.diagnostics);
  }
}

export function changed(path: string, text: string) {
  const { project, unsaved, tour } = get();
  const next = { ...project, edited: true, files: { ...project.files, [path]: text } };
  // A link names the original. After an edit, reloading must bring back the edit.
  if (location.hash || location.search) history.replaceState(null, "", location.pathname);
  set({ project: next, unsaved: unsaved.includes(path) ? unsaved : [...unsaved, path] });
  if (tour === undefined && !get().folder) keepProject(next, false);
  clearTimeout(timer);
  timer = setTimeout(() => void analyse(), 70);
}

/** Prove the current text. A newer edit replaces a check that is still running. */
export async function analyse() {
  if (!engine || !get().project.spec) return;
  const mine = ++round;
  if (get().busy) engine.interrupt();
  const { files, spec } = get().project;
  const seen = cm.current();
  const slow = setTimeout(() => mine === round && set({ busy: true }), 120);
  try {
    await engine.sync(files);
    const live = await engine.call<Analysis>("analyze", { path: spec });
    if (mine !== round) return;
    set({ live, ...(live.syntax ? { tree: live, treeText: files[spec] ?? "", treeVersion: seen.version } : {}) });
    if (get().active === spec) cm.showDiagnostics(live.diagnostics);
    followProof(live);
    await checkRepository(live, mine);
    if (mine === round) noteLesson();
  } catch (e) {
    if (!(e instanceof Interrupted) || mine === round) toast((e as Error).message, true);
  } finally {
    clearTimeout(slow);
    if (mine === round) set({ busy: false });
  }
}

/** Load the first counterexample into the stepper, and drop one that was fixed. */
function followProof(a: Analysis) {
  const names = a.proof?.machines.map((m) => m.name) ?? [];
  const { machine, run } = get();
  const broken = a.diagnostics.find((d) => d.severity === "error" && parseCounterexample(d));
  if (broken) {
    if (run?.source !== "manual") showCounterexample(broken, false);
  } else if (run && (run.source === "counterexample" || !names.includes(run.machine))) set({ run: undefined });
  if (!machine || !names.includes(machine)) set({ machine: broken ? get().machine : names[0] });
}

export function machineOf(d: Diag): string | undefined {
  return /machine `([^`]+)`/.exec(d.message)?.[1];
}

export function showCounterexample(d: Diag, open = true) {
  const c = parseCounterexample(d);
  if (!c) return;
  const machine = machineOf(d) ?? get().machine ?? "";
  const prev = get().run;
  const same = prev?.source === "counterexample" && JSON.stringify(prev.frames) === JSON.stringify(c.frames);
  set({ machine, run: { machine, source: "counterexample", at: same ? prev.at : c.frames.length - 1, ...c } });
  if (open) set({ panel: "behaviour", panelOpen: true });
}

async function checkRepository(a: Analysis, mine: number) {
  const code = Object.keys(get().project.files).some((f) => !isMeta(f));
  if (!code || !a.syntax || a.diagnostics.some((d) => d.severity === "error")) {
    set({ check: undefined });
    return;
  }
  const check = await engine!.call<CheckResult>("check", { path: get().project.spec });
  if (mine === round) set({ check });
}

function noteLesson() {
  const { tour, live, check, solved } = get();
  if (tour === undefined || !live) return;
  const l = LESSONS[tour]!;
  const clean = live.syntax && !live.diagnostics.some((d) => d.severity === "error");
  if (clean && (l.code !== "check" || check?.passed) && !solved.includes(l.id)) {
    set({ solved: [...solved, l.id] });
    remember("solved", get().solved);
  }
}

// ---- editing ---------------------------------------------------------------

const here = (s: Pos, version = get().treeVersion): Pos => cm.mapSpan(s, version);

/** Bring the spec's text into the buffer so structural edits have a target. */
function focusSpec() {
  const { active, project } = get();
  if (active !== project.spec) openFile(project.spec);
}

/**
 * Apply edits given at analysis offsets. `tidy` lays the file out again, which
 * is right after adding or moving things and wrong while someone is typing.
 */
export async function edit(make: (text: string) => Edit[], tidy = true) {
  focusSpec();
  const before = cm.current();
  const edits = make(get().treeText).map((e) => {
    const [from, to] = here([e.from, e.to]);
    return { ...e, from, to };
  });
  if (!tidy || !engine) return cm.apply(edits);
  const next = applyEdits(before.text, edits);
  let out = next;
  try {
    out = await engine.call<string>("format", { text: next });
  } catch {
    // Text that cannot be laid out is still the user's text.
  }
  if (cm.current().version === before.version) cm.setText(out);
}

/** Replace one leaf. `version` is the tree the span came from, which may be older than the current one. */
export function setLeaf(s: Pos, version: number, text: string) {
  focusSpec();
  const [from, to] = here(s, version);
  cm.apply([{ from, to, insert: text }]);
}

/** Why `text` is not a complete fragment, or `null` when it is. */
export async function validate(kind: string, text: string): Promise<string | null> {
  if (!engine) return "the engine is still loading";
  // A newer analysis restarts the engine and drops this question; ask again.
  // Never take silence for a yes, or a half-typed fragment ends up in the file.
  for (let i = 0; i < 20; i++) {
    try {
      return await engine.call<string | null>("fragment", { kind, text });
    } catch (e) {
      if (!(e instanceof Interrupted)) return (e as Error).message;
    }
  }
  return "the engine is busy";
}

export function renameSymbol(from: string, to: string): string | undefined {
  focusSpec();
  const { text } = cm.current();
  const edits = renameEdits(text, from, to);
  if (typeof edits === "string") return edits;
  cm.setText(applyEdits(text, edits));
  return undefined;
}

export async function formatFile() {
  if (!engine || !isMeta(get().active)) return;
  try {
    cm.setText(await engine.call<string>("format", { text: cm.current().text }));
  } catch (e) {
    toast((e as Error).message, true);
  }
}

export function goto(s: Pos) {
  focusSpec();
  const { view } = get();
  if (narrow()) set({ view: "text", panelOpen: false });
  else if (view === "structure") set({ view: "split" });
  requestAnimationFrame(() => cm.reveal(here(s)));
}
export function peek(s: Pos) {
  if (get().active === get().project.spec) cm.reveal(here(s), false);
}

export const ask = <T>(op: string, args: object = {}) =>
  engine ? engine.call<T>(op, { path: get().project.spec, ...args }) : Promise.reject(new Error("the engine is still loading"));

export const languageServer = (method: string, params: object) =>
  ask("lsp", { method, params, path: get().active });

export const stop = () => {
  round++;
  engine?.interrupt();
  set({ busy: false });
};

// ---- files -----------------------------------------------------------------

export function addFile(path: string) {
  const { project } = get();
  if (path in project.files) return openFile(path);
  const text = isMeta(path) ? "type Status = Draft | Published\n\nspec untitled {\n}\n" : "";
  set({ project: { ...project, edited: true, files: { ...project.files, [path]: text } } });
  openFile(path);
}
export function deleteFile(path: string) {
  const { project } = get();
  const files = { ...project.files };
  delete files[path];
  const spec = files[project.spec] !== undefined ? project.spec : Object.keys(files).find(isMeta);
  if (!spec) return;
  set({ project: { ...project, edited: true, files } });
  if (get().tour === undefined && !get().folder) keepProject(get().project, false);
  if (get().active === path || spec !== project.spec) openFile(spec);
  void analyse();
}
export const newSpec = () => {
  set({ tour: undefined });
  openProject(BLANK);
};

const SKIP = new Set(["node_modules", ".git", "target", "dist", "build", ".next", "vendor", "__pycache__", ".venv"]);
const TEXT = /\.(meta|lock|index|json|toml|md|rs|tsx?|jsx?|mjs|cjs|mts|cts|vue|svelte|astro|pyi?|go|java|kts?|scala|c|h|cc|cpp|hpp|sql|ya?ml|sh)$/;
const MAX_FILES = 3000;

export async function openFolder() {
  if (!("showDirectoryPicker" in window)) throw new Error("unsupported");
  const dir = await (window as unknown as { showDirectoryPicker(o: object): Promise<FileSystemDirectoryHandle> })
    .showDirectoryPicker({ mode: "readwrite" });
  const files: Record<string, string> = {};
  const visit = async (d: FileSystemDirectoryHandle, at: string): Promise<void> => {
    for await (const [name, h] of d as unknown as AsyncIterable<[string, FileSystemHandle]>) {
      if (Object.keys(files).length >= MAX_FILES) return;
      if (h.kind === "directory") {
        if (!SKIP.has(name)) await visit(h as FileSystemDirectoryHandle, `${at}${name}/`);
      } else if (TEXT.test(name) || name === ".gitignore") {
        const f = await (h as FileSystemFileHandle).getFile();
        if (f.size < 600_000) files[at + name] = await f.text();
      }
    }
  };
  await visit(dir, "");
  adopt(dir.name, files);
  set({ folder: dir });
}

export function adopt(name: string, files: Record<string, string>) {
  const specs = Object.keys(files).filter(isMeta).sort((a, b) => a.split("/").length - b.split("/").length);
  if (!specs.length) {
    files["gate.meta"] = "spec project {\n}\n";
    specs.push("gate.meta");
  }
  const spec = specs.find((s) => s === "gate.meta") ?? specs[0]!;
  set({ tour: undefined });
  openProject({ name, files, spec });
}

export async function save() {
  const { folder, project, unsaved, active } = get();
  if (!folder) {
    download(active.split("/").pop()!, project.files[active] ?? "");
    return;
  }
  try {
    for (const path of unsaved) {
      const parts = path.split("/");
      let dir = folder;
      for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
      const w = await (await dir.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
      await w.write(project.files[path] ?? "");
      await w.close();
    }
    set({ unsaved: get().unsaved.filter((p) => !unsaved.includes(p)) });
    toast("Saved");
  } catch (e) {
    toast((e as Error).message, true);
  }
}

export function download(name: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function shareLink(): Promise<string | undefined> {
  const link = `${location.origin}${location.pathname}#s=${await pack({ name: get().project.name, files: get().project.files, spec: get().project.spec })}`;
  return link.length > MAX_LINK ? undefined : link;
}
export async function openGitHub(url: string) {
  const ref = parseGitHub(url);
  if (!ref) throw new Error("that is not a link to a .meta file on GitHub");
  const p = await fetchGitHub(ref);
  set({ tour: undefined });
  openProject(p);
}
