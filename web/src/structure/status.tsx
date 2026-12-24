import type { Analysis, CheckResult, Decl, Diag, Pos } from "../engine/types";
import { type T, useT } from "../i18n";

/** What the prover currently knows about something. */
export type Status = "proved" | "bounded" | "refuted" | "error" | "open";

const inside = (d: Diag, s: Pos) => d.span[0] >= s[0] && d.span[1] <= s[1];
export const errorsIn = (a: Analysis | undefined, s: Pos) => (a?.diagnostics ?? []).filter((d) => inside(d, s));

export function statusIn(a: Analysis | undefined, s: Pos, proved: "proved" | "bounded" | undefined): Status {
  const errors = errorsIn(a, s).filter((d) => d.severity === "error");
  if (errors.length) return errors.some((d) => d.code.startsWith("E05")) ? "refuted" : "error";
  return proved ?? "open";
}

const requirement = (check: CheckResult | undefined, d: Decl) =>
  d.kind === "req" ? check?.requirements.find((r) => r.id === d.id?.v)?.status : undefined;

const STATIC = new Set(["files", "file", "layers", "json", "jsonContract", "each", "lockSymbol", "lockLabel", "protect"]);
/** Declarations that state no claim, so there is nothing to prove about them. */
const NO_CLAIM = new Set(["enum", "record", "alias", "fn", "let", "include", "tier", "doc", "base", "proofExhaustive", "trace"]);

/** `undefined` for declarations that claim nothing. */
export function declStatus(a: Analysis | undefined, d: Decl, check?: CheckResult, parent?: Decl): Status | undefined {
  const p = a?.proof;
  const by = (list: { name: string; exhaustive?: boolean; proved?: boolean }[] | undefined, name: string) => {
    const hit = list?.find((x) => x.name === name);
    if (!hit || hit.proved === false) return undefined;
    return hit.exhaustive ? ("proved" as const) : ("bounded" as const);
  };
  switch (d.kind) {
    case "machine":
      // A liveness error may be reported outside the declaration it belongs to.
      return statusIn(a, d.span, by(p?.machines, d.name.v));
    case "decision":
      return statusIn(a, d.span, by(p?.decisions, d.name.v));
    case "law":
      return statusIn(a, d.span, by(p?.laws, d.name.v));
    case "req":
    case "spec": {
      const own = statusIn(a, d.span, undefined);
      if (own !== "open") return own;
      const all = d.items.flatMap((i) => declStatus(a, i, check, d) ?? []);
      if (d.kind === "req" && requirement(check, d) === "fail") return "refuted";
      if (all.includes("refuted")) return "refuted";
      const shown = all.filter((s) => s !== "open");
      return !shown.length ? "open" : shown.includes("bounded") ? "bounded" : "proved";
    }
    case "component": {
      const own = statusIn(a, d.span, undefined);
      if (own !== "open" || !check) return own;
      return check.reconcile.failing_forbids.some((e) => e.from === d.id.v) ? "refuted" : "proved";
    }
    default: {
      const own = statusIn(a, d.span, undefined);
      if (own !== "open") return own;
      if (NO_CLAIM.has(d.kind)) return undefined;
      return STATIC.has(d.kind) && parent && requirement(check, parent) === "pass" ? "proved" : own;
    }
  }
}

export function statusText(t: T, s: Status): string {
  return s === "proved" ? t("Proved") : s === "bounded" ? t("Checked within bounds") : s === "refuted" ? t("Refuted") : s === "error" ? t("Does not compile") : t("Not checked");
}

/**
 * The mark at the end of a proof. Hollow until something is shown, solid when
 * it holds everywhere, half when it holds as far as we looked, split when it fails.
 */
export function Tombstone({ status, size = 11 }: { status: Status; size?: number }) {
  const t = useT();
  const text = statusText(t, status);
  return (
    <svg className={`tomb ${status}`} width={size} height={size} viewBox="0 0 12 12" role="img" aria-label={text}>
      <title>{text}</title>
      {status === "proved" && <rect x="1" y="1" width="10" height="10" />}
      {status === "open" && <rect x="1.75" y="1.75" width="8.5" height="8.5" fill="none" strokeWidth="1.5" />}
      {status === "bounded" && (
        <>
          <rect x="1.75" y="1.75" width="8.5" height="8.5" fill="none" strokeWidth="1.5" />
          <rect x="1" y="6" width="10" height="5" stroke="none" />
        </>
      )}
      {(status === "refuted" || status === "error") && <path d="M1 1H8.2L3.6 11H1Z M10.4 1H11V11H5.8Z" stroke="none" />}
    </svg>
  );
}
