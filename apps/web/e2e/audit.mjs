/**
 * 無障礙與效能檢查，需要先產生網站資料並執行 npm run build。
 * 用法：npm run audit -w apps/web。瀏覽器在其他位置時用 CHROMIUM 指定路徑。
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright";
import { preview } from "vite";

const FIRST_LOAD_KB = 1500; // SPEC §6：壓縮後 1.5 MB 以下
const LAB_MS = 100; // SPEC M2 驗收
const RULES = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const PAGES = {
  全國地圖: "#y=2024",
  縣市地圖: "#y=2022&c=mayor&a=65000",
  村里地圖: "#y=2024&c=president&a=63000010",
  投票所: "#y=2024&c=president&a=63000010002",
  並排比較: "#y=2012&c=president&y2=2016&c2=president",
  選制實驗室: "#lab",
  選區重畫: "#draw",
  村里檔案: "#v=63000010002",
  資料與方法: "#about",
};
const SIZES = [
  { width: 1360, height: 900 },
  { width: 390, height: 844 },
  { width: 320, height: 640 }, // 等於 1280 寬的螢幕放大到 400%
];
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const root = server.resolvedUrls.local[0];
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || undefined,
  args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"],
});
const problems = [];
const fail = (where, what) => problems.push(`${where}：${what}`);

/** 開一頁，等到資料載入完、網路安靜。 */
async function open(hash, viewport, setup) {
  const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  const bodies = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("response", (r) => bodies.push(r.body().catch(() => Buffer.alloc(0))));
  await setup?.(page);
  await page.goto(root + hash, { waitUntil: "networkidle" });
  await page.waitForSelector("main h2", { timeout: 15000 });
  return { context, page, errors, bodies };
}

async function visit([name, hash], viewport) {
  const where = `${name} ${viewport.width}px`;
  const { context, page, errors, bodies } = await open(hash, viewport);
  const kb = (await Promise.all(bodies)).reduce((n, b) => n + gzipSync(b).length, 0) / 1024;
  if (kb > FIRST_LOAD_KB) fail(where, `首次載入 ${kb.toFixed(0)} KB`);
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (extra > 0) fail(where, `畫面比視窗寬 ${extra}px`);
  // 把收合的內容也打開來檢查
  await page.evaluate(() => {
    for (const d of [...document.querySelectorAll("details")].slice(0, 40)) d.open = true;
  });
  await page.evaluate(axe);
  const found = await page.evaluate(
    (rules) => window.axe.run(document, { runOnly: rules }).then((r) => r.violations),
    RULES,
  );
  for (const v of found)
    fail(where, `${v.id}（${v.nodes.length} 處）${v.help}：${v.nodes[0].html.slice(0, 140)}`);
  for (const e of errors) fail(where, e);
  if (!(await page.title()).includes("｜")) fail(where, "沒有分頁標題");
  await context.close();
  return viewport.width === 1360 ? `${name}：壓縮後 ${kb.toFixed(0)} KB` : "";
}

/** 只用鍵盤從全國走到縣市，焦點不可遺失。 */
async function keyboard() {
  const { context, page } = await open("#y=2024", SIZES[0]);
  const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim());
  await page.keyboard.press("Tab");
  if ((await focused()) !== "跳到內容") fail("鍵盤", "第一個停留點不是「跳到內容」");
  await page.keyboard.press("Enter");
  if ((await focused()) !== "全國") fail("鍵盤", "沒有跳到內容標題");
  await page.locator("tbody button", { hasText: "臺北市" }).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
  if ((await focused()) !== "臺北市") fail("鍵盤", `進入下一層後焦點在「${await focused()}」`);
  await context.close();
}

/** 改變規則到畫面更新的時間，取多次中最慢的一次。 */
async function lab() {
  const { context, page } = await open("#lab", SIZES[0]);
  const worst = await page.evaluate(async () => {
    const times = [];
    const radios = [...document.querySelectorAll('input[name="system"]')];
    for (let i = 0; i < 12; i++) {
      const start = performance.now();
      radios[(i + 1) % radios.length].click();
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
      times.push(performance.now() - start);
    }
    return Math.max(...times);
  });
  if (worst > LAB_MS) fail("選制實驗室", `更新花了 ${worst.toFixed(0)} 毫秒`);
  await context.close();
  return `選制實驗室：更新最慢 ${worst.toFixed(0)} 毫秒`;
}

/** 模擬中階手機與慢速 4G，量看到數字與地圖的時間。只報告，不設門檻。 */
async function slowPhone() {
  const start = {};
  const { context, page } = await open("#y=2024", SIZES[1], async (p) => {
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    start.at = Date.now();
    p.waitForSelector(".facts").then(() => {
      start.facts = Date.now();
    });
    p.waitForSelector(".map-label").then(() => {
      start.map = Date.now();
    });
  });
  await page.waitForSelector(".map-label");
  await context.close();
  const s = (t) => ((t - start.at) / 1000).toFixed(1);
  return `慢速手機（未壓縮傳輸，實際會更快）：數字 ${s(start.facts)} 秒，地圖 ${s(start.map)} 秒`;
}

async function downloads() {
  const { context, page } = await open("#about", SIZES[0]);
  const links = await page.locator("a[download]").evaluateAll((a) => a.map((x) => x.href));
  for (const link of links) {
    const r = await page.request.head(link);
    if (!r.ok() || !r.headers()["content-type"]?.includes("zip")) fail("下載", link);
  }
  await context.close();
  return `下載連結 ${links.length} 個`;
}

const jobs = [
  ...SIZES.flatMap((v) => Object.entries(PAGES).map((p) => () => visit(p, v))),
  keyboard,
  downloads,
];
const report = [];
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift())
      report.push(await job().catch((e) => fail("執行", e.message.slice(0, 200))));
  }),
);
report.push(await lab(), await slowPhone()); // 計時項目單獨跑，才不受其他頁影響
console.log(report.filter(Boolean).join("\n"));
await browser.close();
await server.close();
if (problems.length) {
  console.error(`\n有 ${problems.length} 個問題\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("無障礙與效能檢查全部通過");
