import { test as base, expect, type Page } from "@playwright/test";

/** Any error in the console fails the test that caused it. */
export const test = base.extend<{ quiet: undefined }>({
  quiet: [
    async ({ page }, use) => {
      const noise: string[] = [];
      page.on("console", (m) => m.type() === "error" && noise.push(m.text()));
      page.on("pageerror", (e) => noise.push(e.message));
      await use(undefined);
      expect(noise).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export const verdict = (p: Page) => p.locator(".verdict");
export const structure = (p: Page) => p.locator(".structure");

export async function openWith(p: Page, files: Record<string, string>, spec = Object.keys(files)[0]!) {
  await p.addInitScript(
    (project) => localStorage.getItem("mli.project") ?? localStorage.setItem("mli.project", project),
    JSON.stringify({ name: "test", files, spec }),
  );
  await p.goto("/");
  await expect(verdict(p)).toContainText(/Proved|Refuted|Checked|Not checked|compile/);
}
export const command = async (p: Page, name: string) => {
  await p.keyboard.press("ControlOrMeta+k");
  await p.getByRole("combobox", { name: /Search commands/ }).fill(name);
  await p.keyboard.press("Enter");
};
/** The whole document, read from storage because the editor only renders what is visible. */
export const source = (p: Page, file?: string) =>
  p.evaluate((f) => {
    const x = JSON.parse(localStorage.getItem("mli.project")!);
    return x.files[f ?? x.spec] as string;
  }, file);
