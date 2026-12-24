import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { Host } from "../engine/worker";
import type { Analysis, Decision, Diag, Machine } from "../engine/types";
import {
  addRows, appendField, applyEdits, defaultOutput, insertInside, quote, removeItem, removeLines, rename, rowText, swap, walk,
} from "./edits";
import { ALL, defaultGrouping, layout, view } from "./graph";
import { changedFields, parseCounterexample, parseState } from "./trace";

const spec = (p: string) => readFileSync(new URL(`../../../specs/${p}`, import.meta.url), "utf8");

/** The same WebAssembly the browser runs. */
let host: Host;
beforeAll(async () => {
  const wasm = readFileSync(new URL("../engine/core.wasm", import.meta.url));
  host = await Host.start(await WebAssembly.compile(wasm));
});

function call<T>(op: string, args: object): T {
  const r = host.call({ op, ...args });
  if (r.error) throw new Error(r.error);
  return r.ok as T;
}
function analyze(text: string): Analysis {
  call("sync", { files: { "t.meta": text } });
  return call("analyze", { path: "t.meta" });
}
const find = <T>(a: Analysis, kind: string) => [...walk(a.doc!.items)].find((d) => d.kind === kind) as T;
const codes = (a: Analysis) => a.diagnostics.map((d) => d.code);

describe("the engine in WebAssembly", () => {
  it("proves the escrow example", () => {
    const a = analyze(spec("examples/escrow.meta"));
    expect(codes(a)).toEqual([]);
    expect(a.proof!.machines[0]).toMatchObject({ proved: true, states: 7, exhaustive: true });
  });

  it("follows includes and checks a repository on its in-memory disk", () => {
    call("sync", {
      files: {
        "lib/plan.meta": "type Plan = Free | Pro\n",
        "main.meta": 'include "lib/plan.meta"\nspec s { law L { forall p in Plan: p == Free or p == Pro } }',
        "gate.meta": spec("tour/boundary/gate.meta"),
        "src/domain/price.ts": spec("tour/boundary/src/domain/price.ts"),
        "src/web/session.ts": spec("tour/boundary/src/web/session.ts"),
      },
    });
    expect(codes(call("analyze", { path: "main.meta" }))).toEqual([]);
    const r = call<{ passed: boolean }>("check", { path: "gate.meta" });
    expect(r.passed).toBe(false);
    expect(JSON.stringify(r)).toContain("src/domain/price.ts");
  });
});

describe("structural edits", () => {
  it("fills a decision table with the rows the engine suggests", () => {
    const text = spec("tour/1-shipping.meta");
    const a = analyze(text);
    const d = find<Decision>(a, "decision");
    const rows = a.missing!["fee"]!.map((r) => rowText(r, defaultOutput(d, a.enums)));
    expect(codes(analyze(applyEdits(text, [addRows(text, d, rows)])))).toEqual([]);
  });

  it("adds, removes and reorders without losing comments", () => {
    const text = spec("examples/escrow.meta");
    const d = find<Decision>(analyze(text), "decision");
    const swapped = applyEdits(text, swap(text, d.rows[0]!.span, d.rows[1]!.span));
    expect(codes(analyze(swapped))).toEqual([]);
    const cut = applyEdits(text, [removeLines(text, d.rows[2]!.span)]);
    expect(codes(analyze(cut))).toContain("E0510");
    expect(cut.match(/\/\/.*/g)).toEqual(text.match(/\/\/.*/g));

    const m = find<Machine>(analyze(text), "machine");
    const grown = applyEdits(text, [
      appendField(text, m.state.at(-1)!.span, "note: Bool"),
      appendField(text, m.init.at(-1)!.span, "note: false"),
      insertInside(text, m.span, "invariant Quiet { not note }"),
    ]);
    expect(codes(analyze(grown))).toEqual([]);
  });

  it("removes any item of a separated list", () => {
    const text = "type T = A | B | C\nspec s { law L { true } }";
    const e = analyze(text).doc!.items[0] as { variants: { s: [number, number] }[] };
    const spans = e.variants.map((v) => v.s);
    const without = [0, 1, 2].map((i) => applyEdits(text, [removeItem(text, spans, i, "|")]).split("\n")[0]);
    expect(without).toEqual(["type T = B | C", "type T = A | C", "type T = A | B"]);
  });

  it("renames without capturing and refuses names that would", () => {
    const text = spec("examples/escrow.meta");
    const edits = rename(text, "Funded", "Paid");
    if (typeof edits === "string") throw new Error(edits);
    const after = applyEdits(text, edits);
    expect(after).not.toMatch(/\bFunded\b/);
    expect(codes(analyze(after))).toEqual([]);
    expect(rename(text, "Funded", "Open")).toMatch(/already used/);
    expect(rename(text, "Funded", "state")).toMatch(/part of the language/);
    const cli = 'spec s { decision d(n: Int) -> Int { | n | -> | r |\n| _ | -> | 0 |\nbind cli "./x {n} ${n}" } }';
    expect(applyEdits(cli, rename(cli, "n", "count") as never)).toContain('"./x {count} ${n}"');
  });

  it("quotes any string so that it reads back unchanged", () => {
    for (const s of ["plain", 'a "b" \\ c', "tab\tnull\0", "two\nlines", "a\n\n  b", "\nlead", "x\n  ", '日本語 "引用"', 'ends\nwith"']) {
      const a = analyze(`spec s { req R { doc ${quote(s)}\n law L { true } } }`);
      expect(find<{ text: { v: string } }>(a, "doc").text.v).toBe(s);
    }
  });
});

describe("counterexamples", () => {
  it.each([
    ["tour/3-coupon.meta", "E0534"],
    ["tour/4-last-seat.meta", "E0534"],
    ["tour/5-stuck.meta", "E0540"],
  ])("%s becomes a walk through the state graph", (path, code) => {
    const a = analyze(spec(path));
    const d = a.diagnostics[0] as Diag;
    expect(d.code).toBe(code);
    const c = parseCounterexample(d)!;
    expect(c.frames.length).toBeGreaterThan(1);
    expect(c.frames[0]!.action).toBeUndefined();
    expect(c.frames.slice(1).every((f) => f.action)).toBe(true);
    const states = a.proof!.machines[0]!.graph!.states;
    for (const f of c.frames) expect(states).toContain(f.state);
  });

  it("parses nested values and threads", () => {
    const s = parseState('{ m: { A => 1, B => 2 }, n: 3, t: "x, y" } ‖ pay(a: 1, b: 2) at charge, 2× go() at x');
    expect(s.fields).toEqual([["m", "{ A => 1, B => 2 }"], ["n", "3"], ["t", '"x, y"']]);
    expect(s.threads).toEqual(["pay(a: 1, b: 2) at charge", "2× go() at x"]);
    expect([...changedFields("{ a: 1, b: 2 }", "{ a: 1, b: 3 }")]).toEqual(["b"]);
  });
});

describe("state graphs", () => {
  it("draws every state of a small machine and folds a large one", () => {
    const small = analyze(spec("examples/escrow.meta")).proof!.machines[0]!.graph!;
    expect(defaultGrouping(small)).toBe(ALL);
    const p = layout(view(small, ALL));
    expect(p.nodes).toHaveLength(7);
    expect([...p.at.values()].every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true);
    const folded = view(small, "status");
    expect(folded.nodes.map((n) => n.id).sort()).toEqual(["Disputed", "Funded", "Open", "Refunded", "Released"]);
  });
});
