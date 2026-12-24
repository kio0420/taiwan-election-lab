/** 重新產生 README 的示範圖（docs/images/）。需要先執行 npm run build。 */
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { preview } from "vite";

const OUT = fileURLToPath(new URL("../../../docs/images/", import.meta.url));
const WIDE = { width: 1280, height: 800 };
const SHOTS = [
  { name: "map", hash: "#y=2024", size: WIDE },
  { name: "compare", hash: "#y=2012&c=president&m=turnout&y2=2016&c2=president", size: WIDE },
  { name: "village", hash: "#v=63000010002", size: { width: 390, height: 844 } },
  { name: "lab", hash: "#lab&y=2020&s=mmp&t=5&l=34&f=sainte_lague&o=level", size: WIDE },
  { name: "redraw", hash: "#draw&c=66000", size: WIDE },
  { name: "about", hash: "#about", size: WIDE },
];

mkdirSync(OUT, { recursive: true });
const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || undefined,
  args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"],
});
for (const { name, hash, size } of SHOTS) {
  const context = await browser.newContext({
    viewport: size,
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.goto(server.resolvedUrls.local[0] + hash, { waitUntil: "networkidle" });
  await page.waitForSelector("main h2");
  await page.waitForTimeout(1500); // 等地圖畫完
  await page.screenshot({ path: `${OUT}${name}.png` });
  await context.close();
  console.log(`docs/images/${name}.png`);
}
await browser.close();
await server.close();
