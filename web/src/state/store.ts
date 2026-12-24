import { useSyncExternalStore } from "react";
import type { Analysis, CheckResult } from "../engine/types";
import type { Lang } from "../i18n";
import type { Frame } from "../model/trace";

export interface Project {
  name: string;
  files: Record<string, string>;
  /** The `.meta` file being proved. */
  spec: string;
  /** Holds work of the user's own, so it must not be dropped silently. */
  edited?: boolean;
}
export type ViewMode = "structure" | "split" | "text";
export type Panel = "behaviour" | "problems" | "architecture" | "data" | "evaluate" | "export";

export interface Run {
  machine: string;
  source: "counterexample" | "manual";
  frames: Frame[];
  at: number;
  forever?: string;
  loopTo?: number;
}

export interface State {
  project: Project;
  /** File shown in the text pane. */
  active: string;
  /** Latest answer from the engine. */
  live: Analysis | undefined;
  /** Latest answer that parsed; the structure view draws this. */
  tree: Analysis | undefined;
  /** The text `tree` was computed from. */
  treeText: string;
  /** The editor version `tree` was computed from; spans mean nothing without it. */
  treeVersion: number;
  check: CheckResult | undefined;
  engine: "loading" | "ready" | "failed";
  engineError: string | undefined;
  busy: boolean;
  view: ViewMode;
  panel: Panel;
  panelOpen: boolean;
  machine: string | undefined;
  run: Run | undefined;
  tour: number | undefined;
  solved: string[];
  lang: Lang;
  theme: "light" | "dark" | "system";
  palette: "commands" | "open" | undefined;
  toast: { text: string; bad?: boolean } | undefined;
  folder: FileSystemDirectoryHandle | undefined;
  unsaved: string[];
}

export const saved = <K>(key: string, fallback: K): K => {
  try {
    const raw = localStorage.getItem(`mli.${key}`);
    return raw === null ? fallback : (JSON.parse(raw) as K);
  } catch {
    return fallback;
  }
};
const RECENT = 8;
/** Save the current project. A different one with edits moves to the recent list. */
export function keepProject(p: Project, replaces: boolean) {
  const before = saved<Project | null>("project", null);
  if (replaces && before?.edited) {
    const others = saved<Project[]>("recent", []).filter((r) => r.name !== before.name || r.spec !== before.spec);
    remember("recent", [before, ...others].slice(0, RECENT));
  }
  remember("project", p);
}

export function remember(key: string, value: unknown) {
  try {
    localStorage.setItem(`mli.${key}`, JSON.stringify(value));
  } catch {
    // Private windows and full quotas: the session still works, it just is not kept.
  }
}

const browser = typeof window !== "undefined";
let state: State = {
  project: { name: "", files: {}, spec: "" },
  active: "",
  live: undefined,
  tree: undefined,
  treeText: "",
  treeVersion: 0,
  check: undefined,
  engine: "loading",
  engineError: undefined,
  busy: false,
  view: browser && narrow() ? "structure" : saved<ViewMode>("view", "split"),
  panel: "behaviour",
  panelOpen: true,
  machine: undefined,
  run: undefined,
  tour: undefined,
  solved: saved<string[]>("solved", []),
  lang: saved<Lang>("lang", browser && navigator.language.startsWith("ja") ? "ja" : "en"),
  theme: saved<State["theme"]>("theme", "system"),
  palette: undefined,
  toast: undefined,
  folder: undefined,
  unsaved: [],
};

const listeners = new Set<() => void>();
export const get = () => state;
export function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}
export function useApp<T>(select: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => select(state),
  );
}

let timer: ReturnType<typeof setTimeout>;
export function toast(text: string, bad = false) {
  clearTimeout(timer);
  set({ toast: { text, bad } });
  timer = setTimeout(() => set({ toast: undefined }), bad ? 6000 : 2600);
}

/** One pane at a time below this width. */
export function narrow() {
  return window.innerWidth < 900;
}

export const isMeta = (path: string) => path.endsWith(".meta");
