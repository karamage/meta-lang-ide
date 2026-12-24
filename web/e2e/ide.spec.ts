import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { command, expect, openWith, source, structure, test, verdict } from "./helpers";

const spec = (p: string) => readFileSync(new URL(`../../specs/${p}`, import.meta.url), "utf8");
const ESCROW = { "escrow.meta": spec("examples/escrow.meta") };

test("every lesson can be solved from the interface", async ({ page }) => {
  await page.goto("/");
  const tour = page.getByRole("complementary", { name: "Tour" });
  const next = tour.getByRole("button", { name: "Next" });

  await expect(tour).toContainText("The forgotten customer");
  await expect(verdict(page)).toContainText("Refuted");
  await structure(page).getByRole("button", { name: "Add the missing row" }).last().click();
  await expect(verdict(page)).toContainText("Proved");
  await next.click();

  const row = structure(page).getByLabel("days, row 3");
  await expect(row).toHaveValue("30..=60");
  await row.fill("31..=60");
  await next.click();

  await expect(page.locator(".run-kind")).toHaveText("Counterexample");
  await expect(page.locator(".timeline li")).toHaveCount(3);
  await structure(page).getByLabel("refund_purchase: require").fill("spent >= 10");
  await next.click();

  await structure(page).getByLabel("book: await").last().fill("free > 0");
  await next.click();

  await page.getByRole("tab", { name: "Problems" }).click();
  await page.getByRole("button", { name: "Make `ship` fair" }).click();
  await next.click();

  await expect(page.getByText("failed", { exact: true })).toBeVisible();
  await page.getByRole("navigation").getByRole("button", { name: "src/domain/price.ts", exact: true }).click();
  const line = page.locator(".cm-line", { hasText: "import" }).first();
  await line.click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.press("Delete");
  await tour.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("dialog", { name: "Open" })).toBeVisible();
});

test("a half-typed field never reaches the file", async ({ page }) => {
  await openWith(page, ESCROW);
  const cell = structure(page).getByLabel("amount, row 1");
  await cell.fill("0..=");
  await expect(cell).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator(".slot-error")).toBeVisible();
  expect(await source(page)).toBe(ESCROW["escrow.meta"]);
  await cell.press("Escape");
  await expect(cell).toHaveValue("0..=999");
  await expect(verdict(page)).toContainText("Checked within bounds");
});

test("fast typing is never overwritten by a slower analysis", async ({ page }) => {
  await openWith(page, ESCROW);
  const title = structure(page).locator(".req .title textarea").first();
  await title.fill("");
  await title.pressSequentially("Fees stay \\ \"small\" for everyone, always and everywhere", { delay: 25 });
  await expect(title).toHaveValue('Fees stay \\ "small" for everyone, always and everywhere');
  await expect.poll(() => source(page)).toContain('req FEE-001 "Fees stay \\\\ \\"small\\" for everyone, always and everywhere" {');
  const law = structure(page).getByLabel("FeeNeverExceedsAmount", { exact: true });
  await law.focus();
  await law.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
  await law.pressSequentially(" + 1 + 2 + 3 + 4 + 5", { delay: 25 });
  await expect(law).toHaveValue("forall p in Plan, a in Cents: fee(p, a) <= a + 1 + 2 + 3 + 4 + 5");
  await expect.poll(() => source(page)).toContain("<= a + 1 + 2 + 3 + 4 + 5\n");
  await command(page, "Undo");
  await expect(law).not.toHaveValue(/4 \+ 5$/);
});

test("typing through a table lands in the right cells", async ({ page }) => {
  await openWith(page, { "t.meta": spec("tour/1-shipping.meta") });
  await structure(page).getByLabel("fee, row 1").focus();
  for (const n of [11, 222, 3333, 44, 5, 66]) {
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(String(n), { delay: 8 });
    await page.keyboard.press("Enter");
  }
  await expect.poll(async () => (await source(page)).match(/-> \| \d+/g)).toEqual(["-> | 11", "-> | 222", "-> | 3333", "-> | 44", "-> | 5", "-> | 66"]);
  expect((await source(page)).replace(/-> \| \d+ *\|/g, "")).toBe(spec("tour/1-shipping.meta").replace(/-> \| \d+ *\|/g, ""));
});

test("structure and text share one document and one undo history", async ({ page }) => {
  await openWith(page, ESCROW);
  const cell = structure(page).getByLabel("amount, row 1");
  await cell.fill("0..=998");
  await expect(verdict(page)).toContainText("Refuted");
  await expect(page.locator(".decision .missing")).toContainText("999");
  await cell.press("ControlOrMeta+z");
  await expect(cell).toHaveValue("0..=999");
  await expect.poll(() => source(page)).toBe(ESCROW["escrow.meta"]);
});

test("renaming in the structure renames everywhere, and undoes in one step", async ({ page }) => {
  await openWith(page, ESCROW);
  const field = structure(page).getByLabel("variant").nth(1);
  await expect(field).toHaveValue("Funded");
  await field.fill("Paid");
  await field.press("Enter");
  await expect.poll(() => source(page)).not.toContain("Funded");
  await expect(verdict(page)).toContainText("Checked within bounds");
  await command(page, "Undo");
  await expect.poll(() => source(page)).toBe(ESCROW["escrow.meta"]);
});

test("a syntax error keeps the last structure on screen", async ({ page }) => {
  await openWith(page, ESCROW);
  await page.locator(".cm-line", { hasText: "type Plan" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" | |");
  await expect(page.getByText(/Syntax error on line 7/)).toBeVisible();
  await expect(structure(page).getByLabel("amount, row 1")).toHaveCount(1);
  for (let i = 0; i < 4; i++) await page.keyboard.press("Backspace");
  await expect(page.getByText(/Syntax error/)).toHaveCount(0);
});

test("every declaration that can be added is valid as it is", async ({ page }) => {
  await openWith(page, { "main.meta": "spec s {\n}\n" });
  const kinds = ["Enum", "Range type", "Record", "Function", "Decision table", "State machine", "Law", "Requirement", "Decision record", "Component", "File rule", "Command check"];
  for (const [i, k] of [...kinds, ...kinds.slice(0, 7)].entries()) {
    await structure(page).locator(".add-decl").last().getByRole("button", { name: k, exact: true }).click();
    // Each click waits for the analysis of the one before it.
    await expect(structure(page).locator(".card, .req")).not.toHaveCount(0);
    await expect.poll(async () => (await source(page)).split("\n").length, { message: `${k} (${i})` }).toBeGreaterThan(i + 2);
    await page.waitForTimeout(250);
  }
  await page.getByRole("tab", { name: "Problems" }).click();
  await expect(page.locator(".diag.error")).toHaveCount(0);
});

test("machines grow through the structure", async ({ page }) => {
  await openWith(page, ESCROW);
  const m = structure(page).locator(".machine");
  for (const what of ["field", "invariant", "property", "goal", "rule", "action"]) {
    const before = await source(page);
    await m.getByRole("button", { name: what, exact: true }).last().click();
    await expect.poll(() => source(page)).not.toBe(before);
    await page.waitForTimeout(250);
  }
  await expect(verdict(page)).not.toContainText("compile");
  expect(await source(page)).toContain("// An escrow service");
});

test("columns can be added to and removed from a decision table", async ({ page }) => {
  await openWith(page, ESCROW);
  const head = structure(page).locator(".decision thead");
  await head.getByRole("button", { name: "Add parameter" }).click();
  await expect(head.getByLabel("parameter", { exact: true }).nth(2)).toHaveValue("input");
  await expect.poll(() => source(page)).toMatch(/\| plan \| amount +\| input \| ->/);
  await head.getByRole("button", { name: "Remove input" }).click();
  await expect.poll(() => source(page)).toBe(ESCROW["escrow.meta"]);
});

test("a machine can be stepped by hand", async ({ page }) => {
  await openWith(page, ESCROW);
  await page.getByRole("button", { name: "deposit(amount: 100)" }).click();
  await expect(page.locator(".state .changed")).toHaveCount(2);
  await expect(page.locator(".node.now")).toContainText("Funded");
  await page.getByRole("button", { name: "Previous step" }).click();
  await expect(page.locator(".node.now")).toContainText("Open");
});

test("the JSON view edits the same spec and keeps comments", async ({ page }) => {
  await openWith(page, ESCROW);
  await page.getByRole("tab", { name: "Data" }).click();
  const json = page.getByLabel("meta-spec/v1 JSON");
  await expect(json).toHaveValue(/"format": "meta-spec\/v1"/);
  const data = await json.inputValue();
  await json.fill(data.replace('"0..=999"', '"0..=998"'));
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(verdict(page)).toContainText("Refuted");
  expect(await source(page)).toContain("// An escrow service");
  await json.fill(data.replace('"kind": "decision"', '"kind": "decison"'));
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("alert")).toContainText("decison");
});

test("a shared link opens the same project elsewhere", async ({ page, browser }) => {
  // Headless browsers disagree about clipboard permissions, so record what is written.
  await page.addInitScript(() => {
    navigator.clipboard.write = async ([item]) => {
      document.documentElement.dataset.copied = await (await item!.getType("text/plain")).text();
    };
  });
  await openWith(page, ESCROW);
  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.getByText(/Link copied/)).toBeVisible();
  const link = await page.evaluate(() => document.documentElement.dataset.copied!);
  const other = await (await browser.newContext()).newPage();
  await other.goto(link);
  await expect(other.locator(".cm-content")).toContainText("An escrow service");
  await expect(verdict(other)).toContainText("Checked within bounds");
});

test.describe("GitHub links", () => {
  // WebKit does not let tests intercept requests on pages with a service worker.
  test.use({ serviceWorkers: "block" });

test("opening a link keeps the work that was there before", async ({ page }) => {
  await openWith(page, { "mine.meta": "spec mine { law L { true } }\n" });
  await structure(page).locator(".add-decl").last().getByRole("button", { name: "Law" }).click();
  await expect.poll(() => source(page)).toContain("AlwaysTrue");
  await page.route("https://raw.githubusercontent.com/**", (r) => r.fulfill({ body: "spec theirs { law T { true } }", headers: { "access-control-allow-origin": "*" } }));
  await page.goto("/?gh=o/r/theirs.meta");
  await expect(structure(page).getByLabel("spec", { exact: true })).toHaveValue("theirs");
  await structure(page).locator(".add-decl").last().getByRole("button", { name: "Law" }).click();
  await expect.poll(() => source(page)).toContain("AlwaysTrue");
  await page.reload();
  await expect(page.locator(".cm-content")).toContainText("AlwaysTrue");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "test" }).click();
  await expect(structure(page).getByLabel("spec", { exact: true })).toHaveValue("mine");
  await expect(page.locator(".cm-content")).toContainText("AlwaysTrue");
});

test("a spec opens straight from GitHub, includes and all", async ({ page }) => {
  await page.route("https://raw.githubusercontent.com/o/r/HEAD/**", (r) => {
    const body = r.request().url().endsWith("spec/main.meta") ? 'include "lib/t.meta"\nspec s { law L { forall p in Plan: p == p } }' : "type Plan = A | B";
    return r.fulfill({ body, headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto("/?gh=o/r/spec/main.meta");
  await expect(verdict(page)).toContainText("Proved");
  await expect(page.getByRole("navigation")).toContainText("t.meta");
});
});

test("typing stays responsive while a large machine is being checked", async ({ page }) => {
  const big = `spec s { machine M { state { ${["a", "b", "c", "d"].map((v) => `${v}: Int where self in 0..=24`).join(", ")} } init { a: 0, b: 0, c: 0, d: 0 } invariant I { a >= 0 }
${["a", "b", "c", "d"].map((v) => `action up_${v}() { require ${v} < 24 step { ${v} = ${v} + 1 } }`).join("\n")}
verify { max_states 500000 depth 200 deadlocks false } } }`;
  await openWith(page, ESCROW);
  await page.evaluate((text) => localStorage.setItem("mli.project", JSON.stringify({ name: "big", files: { "big.meta": text }, spec: "big.meta" })), big);
  await page.reload();
  await expect(verdict(page)).toContainText("Checking");
  await page.locator(".cm-content").click();
  const started = Date.now();
  await page.keyboard.type("// hello");
  await expect(page.locator(".cm-content")).toContainText("// hello");
  expect(Date.now() - started).toBeLessThan(1500);
  await verdict(page).getByRole("button", { name: "Stop" }).click();
  await expect(verdict(page)).not.toContainText("Checking");
});

test("works offline after the first visit", async ({ page, context }) => {
  await page.goto("/");
  await expect(verdict(page)).toContainText("Refuted");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect(verdict(page)).toContainText("Refuted");
  await context.setOffline(true);
  await page.reload();
  await expect(verdict(page)).toContainText("Refuted");
});

test("exports and evaluates", async ({ page }) => {
  await openWith(page, ESCROW);
  await page.getByRole("tab", { name: "Export" }).click();
  await page.getByRole("button", { name: "TLA+" }).click();
  await expect(page.locator(".output")).toContainText("MODULE");
  await page.getByRole("tab", { name: "Evaluate" }).click();
  await page.getByLabel(/Type an expression/).fill("fee(Free, 2_000)");
  await page.keyboard.press("Enter");
  await expect(page.locator(".answer")).toHaveText("50");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("nothing overflows and every pane is one tap away", async ({ page }) => {
    await page.goto("/");
    await expect(verdict(page)).toContainText("Refuted");
    await expect(page.locator(".decision")).toBeVisible();
    for (const name of ["Text", "Structure"]) await page.locator(".pane-tabs").getByRole("button", { name }).tap();
    for (const name of ["Behaviour", "Problems", "Architecture", "Data", "Evaluate", "Export"]) {
      await page.getByRole("tab", { name }).tap();
      await expect(page.getByRole("tabpanel")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    }
  });
});

for (const scheme of ["light", "dark"] as const) {
  test(`has no accessibility violations (${scheme})`, async ({ page }) => {
    // Eight full-page scans take a while on a small CI machine.
    test.slow();
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/");
    const scan = async (where: string) => {
      const r = await new AxeBuilder({ page }).analyze();
      expect(r.violations.map((v) => `${where}: ${v.id} ${v.nodes.slice(0, 3).map((n) => `${n.target} ${n.any[0]?.message ?? ""}`).join(" / ")}`)).toEqual([]);
    };
    await expect(verdict(page)).toContainText("Refuted");
    await scan("table lesson");
    await page.locator(".tour-steps button").nth(2).click();
    await expect(page.locator(".run-kind")).toHaveText("Counterexample");
    await scan("machine lesson");
    await page.locator(".tour-steps button").nth(5).click();
    await expect(page.getByText("failed", { exact: true })).toBeVisible();
    await scan("architecture");
    for (const name of ["Problems", "Data", "Evaluate", "Export"]) {
      await page.getByRole("tab", { name }).click();
      await scan(name);
    }
    await page.keyboard.press("ControlOrMeta+k");
    await scan("palette");
  });
}
