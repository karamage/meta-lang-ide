import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentUnit } from "@codemirror/language";
import { type Diagnostic, lintGutter, setDiagnostics } from "@codemirror/lint";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { ChangeSet, EditorSelection, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, hoverTooltip, keymap, lineNumbers,
} from "@codemirror/view";
import type { Diag, Pos } from "../engine/types";
import { get, isMeta } from "../state/store";
import { completions, metaHighlight, metaLanguage } from "./language";

/**
 * The one text buffer behind every view. The structure view edits through it
 * too, so undo is a single history no matter where a change was made.
 */
let view: EditorView | undefined;
/** Text, history and scroll position of the files that are not on screen. */
const states = new Map<string, { state: EditorState; top: number }>();
let path = "";
let version = 0;
/** Changes made after a given version, for mapping older offsets forward. */
let log: { path: string; version: number; changes: ChangeSet }[] = [];

export interface Hooks {
  changed(path: string, text: string): void;
  ask(method: string, params: object): Promise<unknown>;
  goto(span: Pos): void;
}
let hooks: Hooks;

const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "13px" },
  ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.65" },
  ".cm-content": { paddingBottom: "40vh" },
});

function extensions(p: string): Extension {
  const meta = isMeta(p);
  return [
    lineNumbers(), foldGutter(), highlightActiveLine(), highlightActiveLineGutter(), history(), drawSelection(),
    bracketMatching(), closeBrackets(), highlightSelectionMatches(), indentUnit.of("  "), EditorView.lineWrapping,
    EditorState.allowMultipleSelections.of(true), EditorView.contentAttributes.of({ "aria-label": p, tabindex: "0" }),
    meta
      ? [
          metaLanguage, metaHighlight, lintGutter(), autocompletion({ override: [completions(() => get().tree)] }),
          hoverTooltip(async (v, pos) => {
            const line = v.state.doc.lineAt(pos);
            const r = (await hooks.ask("textDocument/hover", {
              position: { line: line.number - 1, character: pos - line.from },
            }).catch(() => null)) as { contents?: { value?: string } } | null;
            const text = r?.contents?.value;
            if (!text) return null;
            return {
              pos,
              create: () => {
                const dom = document.createElement("div");
                dom.className = "hover-doc";
                dom.append(...markdown(text));
                return { dom };
              },
            };
          }),
          EditorView.domEventHandlers({
            mousedown(e, v) {
              if (!(e.metaKey || e.ctrlKey)) return false;
              const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
              if (pos === null) return false;
              void definition(pos);
              e.preventDefault();
              return true;
            },
          }),
        ]
      : autocompletion(),
    keymap.of([
      { key: "F12", run: (v) => (void definition(v.state.selection.main.head), true) },
      ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab,
    ]),
    theme,
    EditorView.updateListener.of((u) => {
      if (!u.docChanged) return;
      version++;
      log.push({ path, version, changes: u.changes });
      if (log.length > 2000) log = log.slice(-1000);
      hooks.changed(path, u.state.doc.toString());
    }),
  ];
}

/** Bold, code and code blocks are all the language server emits. */
function markdown(src: string): Node[] {
  return src.split(/```\w*\n?/).flatMap((part, i): Node[] => {
    if (i % 2) {
      const pre = document.createElement("pre");
      pre.textContent = part.trimEnd();
      return [pre];
    }
    return part.split(/\n+/).filter((l) => l.trim()).map((l) => {
      const p = document.createElement("p");
      l.split(/(`[^`]+`|\*\*[^*]+\*\*)/).forEach((s) => {
        const el = document.createElement(s.startsWith("`") ? "code" : s.startsWith("**") ? "strong" : "span");
        el.textContent = s.replace(/^(`|\*\*)|(`|\*\*)$/g, "");
        p.append(el);
      });
      return p;
    });
  });
}

async function definition(pos: number) {
  const doc = view!.state.doc;
  const line = doc.lineAt(pos);
  const r = (await hooks.ask("textDocument/definition", {
    position: { line: line.number - 1, character: pos - line.from },
  }).catch(() => null)) as { uri?: string; range?: { start: { line: number; character: number } } } | null;
  const file = r?.uri?.split("/ws/")[1];
  if (!r?.range || !file || !(file in get().project.files)) return;
  open(file);
  const at = view!.state.doc.line(r.range.start.line + 1).from + r.range.start.character;
  hooks.goto([at, at]);
}

export function mount(parent: HTMLElement, h: Hooks) {
  hooks = h;
  view = new EditorView({ parent });
  return () => {
    view?.destroy();
    view = undefined;
  };
}

export function reset() {
  states.clear();
  log = [];
  path = "";
}

export function open(p: string) {
  if (!view || p === path) return;
  if (path) states.set(path, { state: view.state, top: view.scrollDOM.scrollTop });
  path = p;
  const text = get().project.files[p] ?? "";
  const known = states.get(p);
  const same = known?.state.doc.toString() === text;
  view.setState(same ? known!.state : EditorState.create({ doc: text, extensions: extensions(p) }));
  view.scrollDOM.scrollTop = same ? known!.top : 0;
  // A buffer rebuilt from text shares no history with the old one.
  if (!same) log = log.filter((l) => l.path !== p);
  version++;
}

export const current = () => ({ path, version, text: view?.state.doc.toString() ?? "" });

/** Offsets from an analysis of `since` moved to where that text is now. */
export function mapSpan(s: Pos, since: number): Pos {
  let [a, b] = s;
  const point = a === b;
  for (const l of log) {
    if (l.path !== path || l.version <= since) continue;
    if (Math.max(a, b) > l.changes.length) return s;
    a = l.changes.mapPos(a, point ? 1 : -1);
    b = l.changes.mapPos(b, 1);
  }
  return [a, Math.max(a, b)];
}
/** Apply edits exactly as given, so later offsets map precisely. */
export function apply(edits: { from: number; to: number; insert: string }[]) {
  view?.dispatch({ changes: edits, userEvent: "input.structure" });
}

/** Replace the whole text through the smallest single change. */
export function setText(next: string) {
  if (!view) return;
  const old = view.state.doc.toString();
  if (old === next) return;
  let a = 0;
  while (a < old.length && a < next.length && old[a] === next[a]) a++;
  let b = 0;
  while (b < old.length - a && b < next.length - a && old[old.length - 1 - b] === next[next.length - 1 - b]) b++;
  view.dispatch({ changes: { from: a, to: old.length - b, insert: next.slice(a, next.length - b) }, userEvent: "input.structure" });
}

export function reveal(s: Pos, focus = true) {
  if (!view) return;
  const max = view.state.doc.length;
  const sel = EditorSelection.range(Math.min(s[0], max), Math.min(s[1], max));
  view.dispatch({ selection: sel, effects: EditorView.scrollIntoView(sel, { y: "center" }) });
  if (focus) view.focus();
}

export function showDiagnostics(list: Diag[]) {
  if (!view) return;
  const max = view.state.doc.length;
  const items: Diagnostic[] = list.map((d) => ({
    from: Math.min(d.span[0], max),
    to: Math.min(Math.max(d.span[1], d.span[0]), max),
    severity: d.severity,
    source: d.code,
    message: d.help ? `${d.message}\n${d.help}` : d.message,
  }));
  view.dispatch(setDiagnostics(view.state, items));
}

export const undoEdit = () => view && undo(view);
export const redoEdit = () => view && redo(view);
