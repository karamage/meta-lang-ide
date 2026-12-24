import type { Finding } from "../engine/types";
import { useT } from "../i18n";
import { parseCounterexample } from "../model/trace";
import { edit, goto, openFile, showCounterexample } from "../state/controller";
import { useApp } from "../state/store";
import { fixesFor } from "./fixes";

/** Findings of the repository checks, flattened. */
export function useFindings(): { req: string; summary: string; findings: Finding[] }[] {
  const check = useApp((s) => s.check);
  return (check?.requirements ?? []).flatMap((r) =>
    r.checks
      .filter((c) => c.status === "fail" || c.status === "failed" || c.status === "error")
      .map((c) => ({ req: r.id ?? r.title ?? "", summary: c.label ?? c.contract ?? c.summary ?? c.kind, findings: c.findings })),
  );
}

export function FindingList() {
  const t = useT();
  const groups = useFindings();
  return (
    <>
      {groups.map((g, i) => (
        <li key={`c${i}`} className="diag error">
          <span className="code">{g.req}</span>
          <div>
            <p>{g.summary}</p>
            {g.findings.map((f, j) => (
              <p key={j} className="help">
                {f.file && <button type="button" className="link" onClick={() => openFile(f.file!)}>{f.file}{f.line ? `:${f.line}` : ""}</button>} {f.message}
              </p>
            ))}
          </div>
          <span className="where">{t("Repository checks")}</span>
        </li>
      ))}
    </>
  );
}

export function Problems() {
  const t = useT();
  const live = useApp((s) => s.live);
  const text = useApp((s) => s.project.files[s.project.spec] ?? "");
  const count = useFindings().length;
  if (!live) return <div className="blank" aria-busy="true" />;
  if (!live.diagnostics.length && !count) return <div className="blank"><p>{t("No problems. Everything declared here holds.")}</p></div>;
  return (
    <ul className="problems">
      {live.diagnostics.map((d, i) => (
        <li key={i} className={`diag ${d.severity}`}>
          <span className="code">{d.code}</span>
          <div>
            <p><button type="button" className="message" onClick={() => goto(d.span)}>{d.message}</button></p>
            {d.help && <p className="help">{d.help}</p>}
            {!parseCounterexample(d) && d.notes.map((n, j) => <pre key={j}>{n}</pre>)}
            <div className="row-actions">
              {live.syntax && fixesFor(d, live, text, t).map((f) => (
                <button type="button" className="fix" key={f.label} onClick={() => void edit(f.edits)}>{f.label}</button>
              ))}
              {parseCounterexample(d) && <button type="button" className="ghost-btn" onClick={() => showCounterexample(d)}>{t("Show trace")}</button>}
            </div>
          </div>
          <button type="button" className="where link" onClick={() => goto(d.span)}>{t("Line {0}", d.line)}</button>
        </li>
      ))}
      <FindingList />
    </ul>
  );
}
