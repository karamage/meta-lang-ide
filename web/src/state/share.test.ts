import { expect, it } from "vitest";
import { fetchGitHub, pack, parseGitHub, unpack } from "./share";

it("round-trips a project through a link", async () => {
  const p = { name: "送料", spec: "a.meta", files: { "a.meta": "spec s {}", "src/x.ts": "…" } };
  expect(await unpack(await pack(p))).toEqual(p);
});

it("drops unsafe paths and rejects links without a spec", async () => {
  const evil = { name: "x", spec: "../a.meta", files: { "../a.meta": "x", "/etc/b.meta": "x", "ok.meta": "y" } };
  expect(await unpack(await pack(evil))).toEqual({ name: "x", spec: "ok.meta", files: { "ok.meta": "y" } });
  await expect(unpack(await pack({ name: "x", spec: "", files: {} }))).rejects.toThrow(/no \.meta/);
});

it("understands the ways people paste GitHub files", () => {
  const want = { owner: "a", repo: "b.c", ref: "main", path: "x/y.meta" };
  expect(parseGitHub("https://github.com/a/b.c/blob/main/x/y.meta#L3")).toEqual(want);
  expect(parseGitHub("https://raw.githubusercontent.com/a/b.c/main/x/y.meta")).toEqual(want);
  expect(parseGitHub("a/b.c@main/x/y.meta")).toEqual(want);
  expect(parseGitHub("a/b.c/x/y.meta")).toEqual({ ...want, ref: "HEAD" });
  for (const bad of ["https://evil.example/a/b/blob/main/x.meta", "a/b/readme.md", "a/b/../../x.meta", ""]) {
    expect(parseGitHub(bad)).toBeUndefined();
  }
});

it("fetches includes next to the file that names them", async () => {
  const disk: Record<string, string> = { "s/main.meta": 'include "lib/t.meta"\nspec s {}', "s/lib/t.meta": "type A = B | C" };
  const fake = (async (url: string) => {
    const text = disk[url.split("/HEAD/")[1]!];
    return new Response(text ?? "", { status: text ? 200 : 404 });
  }) as typeof fetch;
  const p = await fetchGitHub(parseGitHub("o/r/s/main.meta")!, fake);
  expect(p.files).toEqual(disk);
});
