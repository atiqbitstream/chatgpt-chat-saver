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
  { file: 'c/app-2026-one-turn-mounted.html', layout: 'generic:data-conversation-role', messages: 24, questions: 12, column: 768, bubbleRight: true, answers: 12, bubblePad: 20, font: true },
  // 80 turns (+ a second assistant message in every 7th turn), lazy-loaded history, virtualised, wrong height estimates
  { file: 'c/app-2026-long-lazy-history.html', layout: 'generic:data-conversation-role', messages: 171, questions: 80, answers: 80, strictOrder: 80 },
  { file: 'c/app-2026-container-width.html', layout: 'generic:data-conversation-role', messages: 16, questions: 8, column: 768, bubbleRight: true },
];
let failures = 0;
const check = (ok, what) => (ok ? console.log('  ✔', what) : (failures++, console.log('  ✖', what)));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cs-layouts-'));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, pipe: true, protocolTimeout: 900000, userDataDir: profile, defaultViewport: { width: 1600, height: 900 },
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
    if (c.answers) {
      const filled = [...html.matchAll(/Answer (\d+): the/g)].length;
      check(filled === c.answers, `every answer captured with its content (${filled}/${c.answers})`);
    }
    if (c.font) check(/@font-face[^}]*url\("file:\/\/[^"]*fonts\/fixture-sans\.woff2"\)/.test(data.css), 'font file links made absolute (so they can be embedded)');
    check(!/<textarea|You said:|aria-label="(Copy|Edit message|Good response)"/.test(html), 'composer, screen-reader labels and action buttons removed');
    const nums = [...html.matchAll(/Question (\d+):/g)].map((m) => +m[1]);
    if (c.strictOrder) {
      const want = Array.from({ length: c.strictOrder }, (_, i) => i + 1).join(',');
      check(nums.join(',') === want, `every question 1..${c.strictOrder} present exactly once, in order (got ${nums.length}: first ${nums.slice(0, 3)}…, last …${nums.slice(-3)})`);
      const tools = [...html.matchAll(/Tool step for turn (\d+)/g)].length;
      check(tools === Math.floor(c.strictOrder / 7), `both answer messages kept in two-message turns (${tools}/${Math.floor(c.strictOrder / 7)})`);
    }
    check(nums.every((n, i) => i === 0 || n > nums[i - 1]), 'messages in conversation order');
    const out = await browser.newPage();
    await out.setContent(html, { waitUntil: 'load' });
    const s = await out.evaluate(() => {
      const p = document.querySelector('li[data-message-role="assistant"] p');
      const li = document.querySelector('li[data-message-role="user"]');
      const bubble = li && [...li.querySelectorAll('*')].find((e) => getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)' && e.textContent.trim());
      const lr = li && li.getBoundingClientRect(), br = bubble && bubble.getBoundingClientRect(), pr = p && p.getBoundingClientRect();
      return {
        turns: document.querySelectorAll('ol[data-conversation-transcript] > li').length, rail: document.querySelectorAll('.cs-rail-item').length, bar: !!document.querySelector('.cs-bar'),
        pWidth: pr && Math.round(pr.width), pCentred: pr && Math.abs(pr.left + pr.width / 2 - innerWidth / 2) < 30, pLeft: pr && Math.round(pr.left),
        bubbleRight: br && lr && br.right > lr.right - 30 && br.width < lr.width * 0.8,
        bubblePad: bubble && parseFloat(getComputedStyle(bubble).paddingLeft),
      };
    });
    check(s.bar && s.turns === c.messages && s.rail === c.questions, `saved page opens in the editor (${s.turns} turns, ${s.rail} questions on the rail)`);
    if (c.column) check(Math.abs(s.pWidth - c.column) < 4 && s.pCentred, `reading column ${s.pWidth}px wide and centred like ChatGPT (expected ${c.column}px)`);
    if (c.bubbleRight) check(s.bubbleRight, 'question bubble right-aligned at its original width');
    if (c.bubblePad) check(s.bubblePad === c.bubblePad, `question bubble keeps its padding (${s.bubblePad}px), text not cut at the corners`);
    if (s.pLeft != null) check(s.pLeft >= 0, `no text clipped at the left edge (x=${s.pLeft})`);
    await page.close();
    await out.close();
  }
} finally {
  await browser.close();
  await fs.rm(profile, { recursive: true, force: true });
}
console.log(failures ? `✖ ${failures} check(s) failed` : '✔ all layout checks passed');
process.exit(failures ? 1 : 0);
