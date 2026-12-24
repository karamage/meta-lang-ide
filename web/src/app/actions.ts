import type { Decl } from "../engine/types";
import type { T } from "../i18n";
import { peek, shareLink } from "../state/controller";
import { get, narrow, set, toast } from "../state/store";
import { anchor } from "../structure/Structure";

export function showDecl(d: Decl) {
  if (narrow()) set({ panelOpen: false, view: "structure" });
  else if (get().view === "text") set({ view: "split" });
  if (d.kind === "machine") set({ machine: d.name.v, ...(get().run?.machine === d.name.v ? {} : { run: undefined }) });
  requestAnimationFrame(() => {
    const el = document.getElementById(anchor(d));
    el?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    peek(d.span);
  });
}

export async function share(t: T) {
  const link = await shareLink();
  if (!link) return toast(t("This project is too large for a link."), true);
  try {
    await navigator.clipboard.writeText(link);
    toast(t("Link copied. It contains the whole project."));
  } catch {
    // No clipboard permission: the address bar is the next best place.
    history.replaceState(null, "", link);
  }
}
