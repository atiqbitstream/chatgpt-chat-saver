// Offline test of the layout-agnostic capture against local copies of ChatGPT page structures (no login needed).
//   npm run test:layouts
// Each fixture mimics a real ChatGPT layout: the 2025 logged-in app, the 2026 app (paired turns, virtualised
// scrolling) and an unknown layout (falls back to saving the whole conversation area).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';
import '../src/page.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'test', 'fixtures');
const capture = (await fs.readFile(path.join(ROOT, 'src', 'capture.js'), 'utf8')).replace(/^[\s\S]*?(async function captureChatGPTShare)/, '$1');
const editor = { js: globalThis.csPage.escScript(await fs.readFile(path.join(ROOT, 'src', 'editor.js'), 'utf8')), css: await fs.readFile(path.join(ROOT, 'src', 'editor.css'), 'utf8') };
const CASES = [
  { file: 'app-2025.html', layout: 'generic:data-message-author-role', messages: 10, questions: 5 },
  { file: 'c/app-2026-virtualised.html', layout: 'generic:data-conversation-role', messages: 60, questions: 30 },
  { file: 'c/unknown-layout.html', layout: 'page', messages: 1, questions: 0 },
];
let failures = 0;
const check = (ok, what) => (ok ? console.log('  ✔', what) : (failures++, console.log('  ✖', what)));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cs-layouts-'));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, pipe: true, userDataDir: profile, defaultViewport: { width: 1280, height: 900 },
});
try {
  for (const c of CASES) {
    console.log(c.file);
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(FIX, c.file)).href);
    const t = Date.now();
    const data = await page.evaluate(`(${capture})({})`);
    const ms = Date.now() - t;
    check(data.stats.layout === c.layout, `layout detected: ${data.stats.layout} (${ms} ms)`);
    check(data.stats.messages === c.messages, `${data.stats.messages} messages captured`);
    const { html } = globalThis.csPage.buildPage({ data, images: {}, editor });
    check(!/<textarea|You said:|aria-label="(Copy|Edit message|Good response)"/.test(html), 'composer, screen-reader labels and action buttons removed');
    const nums = [...html.matchAll(/Question (\d+):/g)].map((m) => +m[1]);
    check(nums.every((n, i) => i === 0 || n > nums[i - 1]), 'messages in conversation order');
    const out = await browser.newPage();
    await out.setContent(html, { waitUntil: 'load' });
    const s = await out.evaluate(() => ({ turns: document.querySelectorAll('ol[data-conversation-transcript] > li').length, rail: document.querySelectorAll('.cs-rail-item').length, bar: !!document.querySelector('.cs-bar') }));
    check(s.bar && s.turns === c.messages && s.rail === c.questions, `saved page opens in the editor (${s.turns} turns, ${s.rail} questions on the rail)`);
    await page.close();
    await out.close();
  }
} finally {
  await browser.close();
  await fs.rm(profile, { recursive: true, force: true });
}
console.log(failures ? `✖ ${failures} check(s) failed` : '✔ all layout checks passed');
process.exit(failures ? 1 : 0);
