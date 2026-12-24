import { useEffect, useRef, useState } from "react";
import { Icon } from "../app/icons";
import { type T, useT } from "../i18n";
import { setText } from "../editor/cm";
import { ask, download, openFile } from "../state/controller";
import { get, toast, useApp } from "../state/store";
import { Code, suggestions } from "../structure/Slot";

export async function copy(t: T, text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(t("Copied"));
  } catch (e) {
    toast((e as Error).message, true);
  }
}

function Json({ text }: { text: string }) {
  return (
    <>
      {text.split(/("(?:\\.|[^"\\])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?)/).map((s, i) =>
        i % 2 ? <span key={i} className={s.endsWith(":") ? "tk-def" : s.startsWith('"') ? "tk-string" : "tk-number"}>{s}</span> : s,
      )}
    </>
  );
}

export function Data() {
  const t = useT();
  const spec = useApp((s) => s.project.spec);
  const source = useApp((s) => s.project.files[spec] ?? "");
  const [shown, setShown] = useState("");
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let stale = false;
    ask("toData", { text: source }).then((v) => !stale && setShown(JSON.stringify(v, null, 2)), () => {});
    return () => {
      stale = true;
    };
  }, [source]);
  useEffect(() => {
    setDraft(undefined);
    setError(undefined);
  }, [spec]);
  const text = draft ?? shown;
  const apply = async () => {
    try {
      const data = JSON.parse(text) as unknown;
      const next = await ask<string>("fromData", { data, base: source });
      openFile(spec);
      setText(next);
      setDraft(undefined);
      setError(undefined);
      toast(t("Applied"));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="tool">
      <div className="tool-bar">
        <p className="dim">{t("The same spec as JSON. Edit it here, or have a language model write it.")}</p>
        {draft !== undefined && (
          <>
            <button type="button" className="fix" onClick={() => void apply()}>{t("Apply")}</button>
            <button type="button" className="ghost-btn" onClick={() => { setDraft(undefined); setError(undefined); }}>{t("Revert")}</button>
          </>
        )}
        <button type="button" className="ghost-btn" onClick={() => void copy(t, text)}><Icon name="copy" size={13} /> {t("Copy")}</button>
        <a className="ghost-btn" href="meta-spec.v1.schema.json" download>{t("JSON Schema")}</a>
      </div>
      {error && <p className="problem error" role="alert">{error}</p>}
      <div className="code-area">
        <pre aria-hidden="true"><Json text={text} />{"\n"}</pre>
        <textarea aria-label="meta-spec/v1 JSON" spellCheck={false} value={text} onChange={(e) => setDraft(e.target.value)} />
      </div>
    </div>
  );
}

const EXPORTS = [
  ["agent-prompt", "Agent prompt", "md"], ["markdown", "Markdown", "md"], ["html", "HTML explorer", "html"], ["tla", "TLA+", "tla"], ["smt2", "SMT-LIB", "smt2"],
  ["dot", "Graphviz", "dot"], ["scaffold-ts", "TypeScript", "ts"], ["scaffold-py", "Python", "py"], ["scaffold-go", "Go", "go"],
  ["scaffold-rust", "Rust", "rs"], ["github-actions", "GitHub Actions", "yml"], ["json", "Compiled gate", "json"],
] as const;

export function Export() {
  const t = useT();
  const tree = useApp((s) => s.live);
  const name = useApp((s) => s.project.spec.split("/").pop()!.replace(/\.meta$/, ""));
  const [kind, setKind] = useState<string>("agent-prompt");
  const [out, setOut] = useState<{ text: string; coverage?: string | null }>();
  const [error, setError] = useState<string>();
  const ext = EXPORTS.find((e) => e[0] === kind)![2];
  useEffect(() => {
    let stale = false;
    ask<{ text: string; coverage?: string | null }>("export", { kind }).then(
      (r) => !stale && (setOut(r), setError(undefined)),
      (e: Error) => !stale && (setOut(undefined), setError(e.message)),
    );
    return () => {
      stale = true;
    };
  }, [kind, tree]);
  return (
    <div className="export">
      <div className="export-kinds" role="group" aria-label={t("Export")}>
        {EXPORTS.map(([id, label]) => <button type="button" key={id} aria-pressed={id === kind} onClick={() => setKind(id)}>{label}</button>)}
      </div>
      <div className="tool">
        <div className="tool-bar">
          <p className="dim">{error ? `${t("Fix the errors to export")}: ${error}` : out?.coverage}</p>
          {out && (
            <>
              <button type="button" className="ghost-btn" onClick={() => void copy(t, out.text)}><Icon name="copy" size={13} /> {t("Copy")}</button>
              <button type="button" className="ghost-btn" onClick={() => download(`${name}.${ext}`, out.text)}><Icon name="save" size={13} /> {t("Download")}</button>
            </>
          )}
        </div>
        {out && <pre className="output" tabIndex={0}>{out.text}</pre>}
      </div>
    </div>
  );
}

export function Evaluate() {
  const t = useT();
  const tree = useApp((s) => s.tree);
  const [input, setInput] = useState("");
  const [log, setLog] = useState<{ q: string; a: string; bad: boolean }[]>([]);
  const at = useRef(-1);
  const end = useRef<HTMLDivElement>(null);
  const names = suggestions("expr", []);
  const run = async () => {
    const q = input.trim();
    if (!q) return;
    let line: { q: string; a: string; bad: boolean };
    try {
      line = { q, a: await ask<string>("eval", { expr: q }), bad: false };
    } catch (e) {
      line = { q, a: (e as Error).message, bad: true };
    }
    setLog((l) => [...l.slice(-60), line]);
    setInput("");
    at.current = -1;
  };
  useEffect(() => {
    // Newer browsers return a promise here, which React would take for a cleanup function.
    end.current?.scrollIntoView({ block: "nearest" });
  }, [log]);
  // One ready-made call per decision, so there is always something to try.
  const samples = (tree?.proof?.decisions ?? []).flatMap((d) => (d.vectors[0] ? [`${d.name}(${d.vectors[0].args.join(", ")})`] : [])).slice(0, 4);
  return (
    <div className="tool evaluate">
      <div className="log" aria-live="polite">
        {!log.length && <p className="dim">{t("Results use the same evaluator as the prover.")}</p>}
        {log.map((l, i) => (
          <div key={i}><p><Code text={l.q} /></p><p className={l.bad ? "hot" : "answer"}>{l.a}</p></div>
        ))}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <input
          list="names"
          value={input}
          aria-label={t("Type an expression that uses this spec")}
          placeholder={t("Type an expression that uses this spec")}
          spellCheck={false}
          autoCapitalize="off"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
            const past = log.map((l) => l.q).reverse();
            at.current = Math.max(-1, Math.min(past.length - 1, at.current + (e.key === "ArrowUp" ? 1 : -1)));
            setInput(past[at.current] ?? "");
            e.preventDefault();
          }}
        />
        <datalist id="names">{names.map((n) => <option key={n} value={n} />)}</datalist>
        <button type="submit" className="fix">{t("Evaluate")}</button>
      </form>
      {samples.length > 0 && <div className="row-actions">{samples.map((s) => <button type="button" key={s} className="ghost-btn" onClick={() => setInput(s)}><code>{s}</code></button>)}</div>}
      {get().live?.syntax === false && <p className="dim">{t("Does not compile")}</p>}
    </div>
  );
}
