// Records docs/images/demo.gif, the README screenshots and web/public/og.png from the built app.
//   (cd web && npm run build && npm run preview) &  node scripts/demo.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const { chromium } = createRequire(join(root, "web/package.json"))("@playwright/test");
const images = join(root, "docs/images");
const dir = mkdtempSync(join(tmpdir(), "demo-"));
const url = "http://localhost:4173/";
const browser = await chromium.launch();

async function open(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 750 }, locale: "en-US", ...options });
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForSelector(".verdict.refuted");
  return page;
}

async function gif() {
  const page = await open();
  const frames = [];
  const snap = async (seconds) => {
    const file = join(dir, `${String(frames.length).padStart(3, "0")}.png`);
    await page.screenshot({ path: file });
    frames.push(`file '${file}'\nduration ${seconds}`);
  };
  await snap(2.2);
  await page.getByRole("button", { name: "Add the missing row" }).last().hover();
  await snap(0.7);
  await page.getByRole("button", { name: "Add the missing row" }).last().click();
  await page.waitForSelector(".verdict.proved");
  await snap(2);
  await page.locator(".tour-steps button").nth(2).click();
  await page.waitForSelector(".run-kind.hot");
  await page.getByRole("button", { name: "Previous step" }).click();
  await page.getByRole("button", { name: "Previous step" }).click();
  await page.waitForTimeout(200);
  await snap(1.4);
  for (let i = 0; i < 2; i++) {
    await page.getByRole("button", { name: "Next step" }).click();
    await page.waitForTimeout(100);
    await snap(i ? 2.4 : 1.2);
  }
  const guard = page.getByLabel("refund_purchase: require");
  await guard.scrollIntoViewIfNeeded();
  await guard.click();
  await guard.evaluate((e) => e.select());
  await snap(0.8);
  await guard.fill("");
  for (const c of "spent >= 10") {
    await guard.pressSequentially(c);
    await snap(0.07);
  }
  await page.waitForSelector(".verdict.proved");
  await page.waitForTimeout(200);
  await snap(3);
  writeFileSync(join(dir, "list.txt"), `${frames.join("\n")}\n${frames.at(-1).split("\n")[0]}\n`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(dir, "list.txt"), "-vf",
    "fps=14,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle", join(images, "demo.gif")]);
}

async function shot(name, lesson, options) {
  const page = await open({ deviceScaleFactor: 2, ...options });
  if (typeof lesson === "number") await page.locator(".tour-steps button").nth(lesson).click();
  else {
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type(lesson);
    await page.keyboard.press("Enter");
  }
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(images, name) });
}

async function card() {
  const page = await open({ viewport: { width: 1200, height: 630 } });
  await page.locator(".tour-steps button").nth(2).click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(root, "web/public/og.png") });
}

await Promise.all([gif(), shot("race.png", 3), shot("machine-dark.png", "Payment latency", { colorScheme: "dark" }), shot("demo-ja.png", 2, { locale: "ja-JP" }), card()]);
await browser.close();
