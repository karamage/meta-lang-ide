import { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../i18n";
import { walk, declName } from "../model/edits";
import { redoEdit, undoEdit } from "../editor/cm";
import { adopt, addFile, formatFile, newSpec, openFile, openFolder, openGitHub, openLesson, openProject, openSample, save } from "../state/controller";
import { LESSONS, SAMPLES } from "../state/samples";
import { get, type Project, remember, saved, set, toast, useApp } from "../state/store";
import { kindLabel } from "../structure/Structure";
import { showDecl, share } from "./actions";
import { Icon, IconButton } from "./icons";

export function Dialogs() {
  const which = useApp((s) => s.palette);
  if (which === "commands") return <Palette />;
  if (which === "open") return <OpenDialog />;
  return null;
}
const close = () => set({ palette: undefined });

function Modal({ label, className, children }: { label: string; className: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={label} className={className} onClose={close} onClick={(e) => e.target === e.currentTarget && close()}>
      {children}
    </dialog>
  );
}

function Palette() {
  const t = useT();
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const lang = useApp((s) => s.lang);
  const all = useMemo(() => {
    const s = get();
    const cmd = (label: string, run: () => unknown, keys = "") => ({ label, kind: "", keys, run });
    return [
      cmd(t("Open"), () => set({ palette: "open" })),
      cmd(t("Share"), () => share(t)),
      cmd(t("Save"), save, "⌘S"),
      cmd(t("Format"), formatFile, "⇧⌥F"),
      cmd(t("Undo"), undoEdit, "⌘Z"),
      cmd(t("Redo"), redoEdit, "⇧⌘Z"),
      cmd(t("New spec"), newSpec),
      cmd(`${t("Tour")}: ${t("Find the bug")}`, () => openLesson(0)),
      ...(["structure", "split", "text"] as const).map((v) => cmd(t(v === "structure" ? "Structure" : v === "split" ? "Split" : "Text"), () => { set({ view: v }); remember("view", v); })),
      ...(["behaviour", "problems", "architecture", "data", "evaluate", "export"] as const).map((p) => cmd(t(({ behaviour: "Behaviour", problems: "Problems", architecture: "Architecture", data: "Data", evaluate: "Evaluate", export: "Export" } as const)[p]), () => set({ panel: p, panelOpen: true }))),
      ...[...walk(s.tree?.doc?.items ?? [])].filter((d) => declName(d) && d.kind !== "spec").map((d) => ({ label: declName(d)!.v, kind: kindLabel(t, d), keys: "", run: () => showDecl(d) })),
      ...Object.keys(s.project.files).map((f) => ({ label: f, kind: t("Files"), keys: "", run: () => openFile(f) })),
      ...SAMPLES.map((x) => ({ label: x.title[lang === "ja" ? 1 : 0], kind: t("Examples"), keys: "", run: () => openSample(x) })),
    ];
  }, [t, lang]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = all.filter((c) => words.every((w) => `${c.label} ${c.kind}`.toLowerCase().includes(w))).slice(0, 60);
  const run = (i: number) => {
    const c = hits[i];
    if (!c) return;
    close();
    // Let the dialog hand focus back before the command moves it.
    setTimeout(() => void c.run(), 0);
  };
  return (
    <Modal label={t("Commands")} className="palette">
      <input
        autoFocus
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={hits.length ? `cmd-${at}` : undefined}
        aria-label={t("Search commands, files and declarations")}
        placeholder={t("Search commands, files and declarations")}
        value={q}
        onChange={(e) => { setQ(e.target.value); setAt(0); }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const next = (at + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % Math.max(1, hits.length);
            setAt(next);
            document.getElementById(`cmd-${next}`)?.scrollIntoView({ block: "nearest" });
          } else if (e.key === "Enter") {
            e.preventDefault();
            run(at);
          }
        }}
      />
      <ul role="listbox" id="palette-list" aria-label={t("Commands")}>
        {hits.map((c, i) => (
          <li key={`${c.label}${c.kind}${i}`} id={`cmd-${i}`} role="option" aria-selected={i === at} onPointerMove={() => at !== i && setAt(i)} onClick={() => run(i)}>
            <span>{c.label}</span><span className="dim">{c.kind}</span>{c.keys && <kbd>{c.keys}</kbd>}
          </li>
        ))}
      </ul>
      {!hits.length && <p className="dim">{t("Nothing found")}</p>}
    </Modal>
  );
}

function OpenDialog() {
  const t = useT();
  const ja = useApp((s) => (s.lang === "ja" ? 1 : 0));
  const solved = useApp((s) => s.solved);
  const pick = useRef<HTMLInputElement>(null);
  const [recent] = useState(() => saved<Project[]>("recent", []));
  const [url, setUrl] = useState("");
  const attempt = async (f: () => Promise<unknown>) => {
    try {
      await f();
      close();
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast((e as Error).message, true);
    }
  };
  const folder = () => {
    if ("showDirectoryPicker" in window) return void attempt(openFolder);
    toast(t("Your browser cannot open folders. Pick the files instead."), true);
    pick.current?.click();
  };
  return (
    <Modal label={t("Open")} className="opener">
      <header><h2>{t("Open")}</h2><IconButton name="close" label={t("Close")} onClick={close} /></header>
      <div className="open-actions">
        <button type="button" onClick={() => { newSpec(); close(); }}><Icon name="file" /> {t("New spec")}</button>
        <button type="button" onClick={folder}><Icon name="folder" /> {t("Open folder")}</button>
        <button type="button" onClick={() => pick.current?.click()}><Icon name="text" /> {t("Open files")}</button>
        <input
          ref={pick}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            const list = [...(e.target.files ?? [])];
            void attempt(async () => {
              if (list.length) adopt(list[0]!.name, Object.fromEntries(await Promise.all(list.map(async (f) => [f.name, await f.text()] as const))));
            });
          }}
        />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void attempt(() => openGitHub(url)); }}>
        <input value={url} onChange={(e) => setUrl(e.target.value)} aria-label={t("Link to a .meta file")} placeholder="https://github.com/owner/repo/blob/main/spec.meta" />
        <button type="submit" className="fix" disabled={!url.trim()}>{t("Open from GitHub")}</button>
      </form>
      {recent.length > 0 && (
        <>
          <h3>{t("Recent")}</h3>
          <ul className="lessons">
            {recent.map((p, i) => <li key={i}><button type="button" onClick={() => { set({ tour: undefined }); openProject(p); close(); }}><Icon name="file" size={13} />{p.name}</button></li>)}
          </ul>
        </>
      )}
      <h3>{t("Find the bug")}</h3>
      <ol className="lessons">
        {LESSONS.map((l, i) => (
          <li key={l.id}><button type="button" onClick={() => { openLesson(i); close(); }}><span className="n">{i + 1}</span>{l.title[ja]}{solved.includes(l.id) && <Icon name="check" size={13} />}</button></li>
        ))}
      </ol>
      <h3>{t("Examples")}</h3>
      <ul className="samples">
        {SAMPLES.map((s) => (
          <li key={s.id}><button type="button" onClick={() => { openSample(s); close(); }}><strong>{s.title[ja]}</strong><span>{s.about[ja]}</span></button></li>
        ))}
      </ul>
    </Modal>
  );
}

export function NewFile({ done }: { done(): void }) {
  const t = useT();
  const [path, setPath] = useState("");
  return (
    <form className="new-file" onSubmit={(e) => { e.preventDefault(); const p = path.trim().replace(/^\/+/, ""); if (p) addFile(p.includes(".") ? p : `${p}.meta`); done(); }}>
      <input autoFocus value={path} onChange={(e) => setPath(e.target.value)} onBlur={() => !path && done()} onKeyDown={(e) => e.key === "Escape" && done()} aria-label={t("Path of the new file")} placeholder="name.meta" spellCheck={false} autoCapitalize="off" />
    </form>
  );
}
