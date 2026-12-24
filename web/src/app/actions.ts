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
  const link = shareLink();
  // Safari only allows copying during the click itself, so hand it the promise
  // right away instead of waiting for the link first.
  const copied = navigator.clipboard
    ?.write([new ClipboardItem({ "text/plain": link.then((l) => new Blob([l ?? ""], { type: "text/plain" })) })])
    .then(() => true, () => false);
  const url = await link;
  if (!url) return toast(t("This project is too large for a link."), true);
  if (await copied) return toast(t("Link copied. It contains the whole project."));
  history.replaceState(null, "", url);
  toast(t("The link is in the address bar. It contains the whole project."));
}
