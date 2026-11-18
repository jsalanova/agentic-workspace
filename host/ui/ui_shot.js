#!/usr/bin/env node
// Screenshot of a local page for the agents (aw shot). Prints the PNG path and page problems.
const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer-core");

const CHROME_PATHS = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
].filter(Boolean);

const PRESETS = { desktop: [1280, 800], tablet: [820, 1180], mobile: [390, 844] };

function parse(argv) {
  const o = { viewport: "desktop", wait: 800, full: false, dark: false, out: "", selector: "", url: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--full") o.full = true;
    else if (a === "--dark") o.dark = true;
    else if (a === "--viewport") o.viewport = argv[++i];
    else if (a === "--selector") o.selector = argv[++i];
    else if (a === "--wait") o.wait = parseInt(argv[++i], 10) || 0;
    else if (a === "--out") o.out = argv[++i];
    else if (!o.url) o.url = a;
  }
  return o;
}

function size(v) {
  if (PRESETS[v]) return PRESETS[v];
  const m = /^(\d{2,5})x(\d{2,5})$/.exec(v || "");
  if (!m) throw new Error(`invalid viewport '${v}' (desktop|tablet|mobile|WxH)`);
  return [+m[1], +m[2]];
}

(async () => {
  const o = parse(process.argv.slice(2));
  if (!o.url) throw new Error("missing url");
  const u = new URL(o.url);
  if (!["localhost", "127.0.0.1", "[::1]", "host.docker.internal"].includes(u.hostname)) {
    throw new Error("only local URLs (localhost / 127.0.0.1) are allowed");
  }
  const exe = CHROME_PATHS.find((p) => fs.existsSync(p));
  if (!exe) throw new Error("Chrome not found (set CHROME_PATH)");
  const [width, height] = size(o.viewport);
  const out = path.resolve(o.out || `shot-${Date.now()}.png`);
  fs.mkdirSync(path.dirname(out), { recursive: true });

  const browser = await puppeteer.launch({ executablePath: exe, headless: "new", args: ["--no-sandbox"] });
  const problems = [];
  try {
    const page = await browser.newPage();
    await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: o.viewport === "mobile", hasTouch: o.viewport === "mobile" });
    if (o.dark) await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    page.on("console", (m) => { if (m.type() === "error") problems.push(`console error: ${m.text().slice(0, 200)}`); });
    page.on("pageerror", (e) => problems.push(`page error: ${String(e.message).slice(0, 200)}`));
    page.on("requestfailed", (r) => problems.push(`request failed: ${r.url().slice(0, 120)}`));
    await page.goto(o.url, { waitUntil: "load", timeout: 30000 });
    if (o.selector) await page.waitForSelector(o.selector, { timeout: 10000 });
    await new Promise((r) => setTimeout(r, o.wait));
    if (o.selector) {
      const el = await page.$(o.selector);
      await el.screenshot({ path: out });
    } else {
      await page.screenshot({ path: out, fullPage: o.full });
    }
  } finally {
    await browser.close();
  }
  console.log(out);
  console.log(`viewport: ${width}x${height}${o.full ? " (full page)" : ""}`);
  problems.slice(0, 10).forEach((p) => console.log(p));
})().catch((e) => {
  console.error(`ui_shot: ${e.message}`);
  process.exit(1);
});
