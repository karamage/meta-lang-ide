import { useEffect, useId, useMemo, useRef, useState } from "react";
import { highlight } from "../editor/language";
import { redoEdit, undoEdit } from "../editor/cm";
import type { Leaf } from "../engine/types";
import { KEYWORDS, quote } from "../model/edits";
import { peek, renameSymbol, setLeaf, validate } from "../state/controller";
import { get, toast, useApp } from "../state/store";

export type SlotKind = "expr" | "type" | "cell" | "formula" | "ident" | "step" | "quant" | "expect" | "globs" | "value" | "decl" | "prose";

export function Code({ text }: { text: string }) {
  return (
    <>
      {highlight(text).map(([k, s], i) => (k === "space" ? s : <span key={i} className={`tk-${k}`}>{s}</span>))}
    </>
  );
}

const EXPR_WORDS = ["and", "or", "not", "implies", "iff", "in", "true", "false", "forall", "exists", "if", "then", "else", "match", "old"];
const TIME_WORDS = ["always", "eventually", "leads_to", "until", "unless", "possibly"];

/** Names that make sense where the caret is, best guesses first. */
export function suggestions(kind: SlotKind, scope: string[]): string[] {
  const a = get().tree;
  const variants = Object.values(a?.enums ?? {}).flat();
  const types = ["Int", "Bool", "Str", "List", "Set", "Map", "Option", ...Object.keys(a?.enums ?? {}), ...Object.keys(a?.aliases ?? {}), ...Object.keys(a?.records ?? {})];
  if (kind === "type") return types;
  if (kind === "expr" || kind === "formula" || kind === "step" || kind === "quant") {
    return [...new Set([...scope, ...variants, ...(a?.fns ?? []), ...(kind === "formula" ? TIME_WORDS : []), ...EXPR_WORDS])];
  }
  if (kind === "decl") return KEYWORDS;
  return scope;
}

interface Props {
  leaf: Leaf;
  kind: SlotKind;
  label: string;
  /** Extra completions, most relevant first. */
  scope?: string[];
  className?: string;
  /** Commit through something other than replacing the leaf's own text. */
  onCommit?(text: string): void;
  onKey?(e: React.KeyboardEvent<HTMLTextAreaElement>): void;
}

/**
 * A field that edits one leaf of the spec in place. Every keystroke that forms
 * a complete fragment is written through and proved; anything else stays in
 * the field, so the file itself never becomes unparsable from here.
 */
export function Slot({ leaf, kind, label, scope = [], className = "", onCommit, onKey }: Props) {
  const [draft, setDraft] = useState(leaf.v);
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [pick, setPick] = useState(-1);
  const [caret, setCaret] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  /** Texts sent to the file whose analysis has not come back yet, newest last. */
  const sent = useRef<string[]>([]);
  const known = useRef(leaf.v);
  const check = useRef(0);
  const version = useApp((s) => s.treeVersion);
  // Validation takes a moment. Where to write is decided afterwards, from the latest render.
  const place = useRef({ s: leaf.s, version });
  place.current = { s: leaf.s, version };
  const id = useId();

  // Follow the source when it changes elsewhere (text view, undo, rename), but
  // not when an analysis of our own earlier keystrokes arrives late.
  useEffect(() => {
    if (leaf.v === known.current) return;
    known.current = leaf.v;
    const i = sent.current.indexOf(leaf.v);
    if (i >= 0) {
      sent.current = sent.current.slice(i + 1);
      return;
    }
    sent.current = [];
    setDraft(leaf.v);
    setError(null);
  }, [leaf.v]);

  const commit = (text: string) => {
    sent.current.push(text);
    setError(null);
    if (onCommit) onCommit(text);
    else setLeaf(place.current.s, place.current.version, kind === "prose" ? quote(text) : text);
  };

  const change = async (text: string) => {
    setDraft(text);
    if (kind === "ident") return; // names are renamed on Enter or blur
    if (kind === "prose") return commit(text);
    const mine = ++check.current;
    const problem = await validate(kind, text);
    if (mine !== check.current) return;
    if (problem) setError(problem);
    else commit(text.trim());
  };

  const finish = () => {
    setFocused(false);
    if (kind === "ident" && draft !== leaf.v) {
      if (onCommit) return commit(draft);
      const problem = renameSymbol(leaf.v, draft);
      if (problem) {
        toast(problem, true);
        setDraft(leaf.v);
      } else sent.current.push(draft);
      return;
    }
    if (error) {
      // Leaving a half-typed fragment restores what the file says.
      check.current++;
      setDraft(leaf.v);
      setError(null);
    }
  };

  const word = /[A-Za-z_][\w-]*$/.exec(draft.slice(0, caret))?.[0] ?? "";
  const options = useMemo(() => {
    if (!focused || kind === "prose" || kind === "ident") return [];
    const all = suggestions(kind, scope);
    if (!word) return kind === "cell" && (draft === leaf.v || !draft) ? all.filter((o) => o !== draft) : [];
    const low = word.toLowerCase();
    return all.filter((o) => o !== word && o.toLowerCase().startsWith(low)).slice(0, 8);
  }, [focused, kind, scope, word, draft, leaf.v]);

  const accept = (o: string) => {
    const el = ref.current!;
    const from = kind === "cell" && !word ? 0 : caret - word.length;
    const to = kind === "cell" && !word ? draft.length : caret;
    const next = draft.slice(0, from) + o + draft.slice(to);
    setPick(-1);
    void change(next);
    requestAnimationFrame(() => {
      el.setSelectionRange(from + o.length, from + o.length);
      setCaret(from + o.length);
    });
  };

  return (
    <span className={`slot ${kind} ${error ? "bad" : ""} ${className}`}>
      <span className="ghost" aria-hidden="true">
        {kind === "prose" || kind === "ident" ? draft : <Code text={draft} />}
        {draft.endsWith("\n") || !draft ? "\u200b" : ""}
      </span>
      <textarea
        ref={ref}
        rows={1}
        value={draft}
        spellCheck={kind === "prose"}
        autoComplete="off"
        autoCapitalize="off"
        aria-label={label}
        aria-invalid={error !== null}
        aria-describedby={error ? id : undefined}
        role={options.length ? "combobox" : undefined}
        aria-expanded={options.length ? true : undefined}
        aria-controls={options.length ? `${id}-list` : undefined}
        aria-activedescendant={pick >= 0 ? `${id}-${pick}` : undefined}
        onFocus={() => {
          setFocused(true);
          peek(leaf.s);
        }}
        onBlur={finish}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onChange={(e) => {
          setCaret(e.target.selectionStart);
          setPick(-1);
          void change(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          const mod = e.metaKey || e.ctrlKey;
          if (mod && e.key.toLowerCase() === "z") {
            e.preventDefault();
            if (e.shiftKey) redoEdit();
            else undoEdit();
            return;
          }
          if (options.length && (e.key === "ArrowDown" || e.key === "ArrowUp") && (word || pick >= 0)) {
            e.preventDefault();
            const n = options.length;
            setPick((p) => (e.key === "ArrowDown" ? (p + 1) % n : (p <= 0 ? n : p) - 1));
            return;
          }
          if (pick >= 0 && (e.key === "Enter" || e.key === "Tab")) {
            e.preventDefault();
            accept(options[pick]!);
            return;
          }
          if (e.key === "Escape") {
            setDraft(leaf.v);
            setError(null);
            e.currentTarget.blur();
            return;
          }
          onKey?.(e);
          if (e.key === "Enter" && !e.defaultPrevented && (kind !== "prose" || !e.shiftKey) && kind !== "decl") {
            if (!((kind === "expr" || kind === "formula") && e.shiftKey)) {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }
        }}
      />
      {error && focused && <span id={id} className="slot-error" role="status">{error}</span>}
      {options.length > 0 && !error?.startsWith("comments") && (
        <span className="options" role="listbox" id={`${id}-list`}>
          {options.map((o, i) => (
            <span
              key={o}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === pick}
              onMouseDown={(e) => {
                e.preventDefault();
                accept(o);
              }}
            >
              {o}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}
