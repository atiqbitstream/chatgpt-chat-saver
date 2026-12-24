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
  // ChatGPT-style bubbles: the message box shrinks to the bubble and is pushed right by a parent row
  { file: 'c/app-2026-bubbles.html', layout: 'generic:data-conversation-role', messages: 8, questions: 4, column: 768, allBubbles: true, darkMode: true },
  // captured in dark mode (dark class on <html> and a wrapper, OS-dark media rules): Light must give dark text
  { file: 'c/app-2026-dark-capture.html', layout: 'generic:data-conversation-role', messages: 8, questions: 4, column: 768, allBubbles: true, darkMode: true, lightMode: true, osDark: true },
  // the mirror case: captured while ChatGPT was light, viewed in Dark
  { file: 'c/app-2026-light-capture.html', layout: 'generic:data-conversation-role', messages: 8, questions: 4, column: 768, allBubbles: true, darkMode: true },
  // ChatGPT's real DIL theming: lightningcss switch variables, random root class + random pin classes inside messages
  { file: 'c/app-2026-lightningcss-pins.html', layout: 'generic:data-conversation-role', messages: 8, questions: 4, column: 768, allBubbles: true, darkMode: true, lightMode: true },
  // logged-in palette per [data-theme] element + data-theme stamps on answers + escaped utility classes (.py-2\\.5)
  { file: 'c/app-2026-data-theme.html', layout: 'generic:data-conversation-role', messages: 8, questions: 4, column: 768, allBubbles: true, darkMode: true, lightMode: true,
    cssKeeps: ['.py-2\\.5', '.px-\\(--thread-content-margin\\)', '.max-w-\\(--user-chat-width\\)'] },
  { file: 'c/app-2026-data-theme.html', layout: 'generic:data-conversation-role', messages: 8, questions: 4, darkMode: true, lightMode: true, osDark: true },
  // same, with no page background at all (real logged-in pages): the readability net must judge against the canvas
  { file: 'c/app-2026-data-theme-canvas.html', layout: 'generic:data-conversation-role', messages: 8, questions: 4, darkMode: true },
  // heavy answers that take longer to draw than they stay on screen during the walk (must be revisited)
  { file: 'c/app-2026-slow-answers.html', layout: 'generic:data-conversation-role', messages: 24, questions: 12, answers: 12, filledQuestions: 12 },
  // share page that swaps off-screen questions for empty spacers and pins itself to the bottom
  // answers holding contenteditable code editors (not the chat's input box) must be saved whole, code included
  { file: 'c/app-2026-code-editors.html', layout: 'generic:data-conversation-role', messages: 24, questions: 12, answers: 12, mustContain: ['CODE_LINE_1', 'CODE_LINE_5', 'CODE_LINE_8'], mustNotContain: ['Ask anything', 'contenteditable'] },
  { file: 'c/share-2026-spacers.html', layout: 'octane', messages: 20, questions: 10, answers: 10, filledQuestions: 10 },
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
    if (c.osDark) await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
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
    if (c.mustContain) check(c.mustContain.every((x) => html.includes(x)), `kept: ${c.mustContain.filter((x) => !html.includes(x)).join(' ') || 'all'}${c.mustContain.some((x) => !html.includes(x)) ? ' MISSING' : ''}`);
    if (c.mustNotContain) { const body = data.snapshot || data.main || html.slice(html.indexOf('<main'), html.indexOf('</main>')); check(body.length > 1000 && !c.mustNotContain.some((x) => body.includes(x)), `(${body.length} chars) left out: ${c.mustNotContain.filter((x) => body.includes(x)).join(' ') || 'all'}${c.mustNotContain.some((x) => body.includes(x)) ? ' STILL THERE' : ''}`); }
    if (c.cssKeeps) check(c.cssKeeps.every((sel) => data.css.includes(sel + ' {')), `CSS rules for escaped class names kept (${c.cssKeeps.filter((sel) => !data.css.includes(sel + ' {')).join(' ') || 'all'}${c.cssKeeps.some((sel) => !data.css.includes(sel + ' {')) ? ' missing' : ''})`);
    if (c.font) check(/@font-face[^}]*url\("file:\/\/[^"]*fonts\/fixture-sans\.woff2"\)/.test(data.css), 'font file links made absolute (so they can be embedded)');
    check(!/<textarea|You said:|aria-label="(Copy|Edit message|Good response)"/.test(html), 'composer, screen-reader labels and action buttons removed');
    const nums = [...html.matchAll(/Question (\d+):/g)].map((m) => +m[1]);
    if (c.strictOrder) {
      const want = Array.from({ length: c.strictOrder }, (_, i) => i + 1).join(',');
      check(nums.join(',') === want, `every question 1..${c.strictOrder} present exactly once, in order (got ${nums.length}: first ${nums.slice(0, 3)}…, last …${nums.slice(-3)})`);
      const tools = [...html.matchAll(/Tool step for turn (\d+)/g)].length;
      check(tools === Math.floor(c.strictOrder / 7), `both answer messages kept in two-message turns (${tools}/${Math.floor(c.strictOrder / 7)})`);
    }
    if (c.filledQuestions) check(nums.join(',') === Array.from({ length: c.filledQuestions }, (_, i) => i + 1).join(','), `every question kept its text, none saved as an empty placeholder (${nums.length}/${c.filledQuestions})`);
    check(nums.every((n, i) => i === 0 || n > nums[i - 1]), 'messages in conversation order');
    const out = await browser.newPage();
    if (c.osDark) await out.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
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
        bubbles: [...document.querySelectorAll('li[data-message-role="user"]')].map((u) => {
          const b = u.querySelector('[data-user-message-bubble]') || [...u.querySelectorAll('*')].find((e) => getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)');
          if (!b) return { missing: true };
          const ur = u.getBoundingClientRect(), r = b.getBoundingClientRect(), cs = getComputedStyle(b);
          return { right: r.right > ur.right - 30, notFull: r.width <= ur.width * 0.72, pad: parseFloat(cs.paddingLeft), radius: parseFloat(cs.borderTopLeftRadius) };
        }),
      };
    });
    check(s.bar && s.turns === c.messages && s.rail === c.questions, `saved page opens in the editor (${s.turns} turns, ${s.rail} questions on the rail)`);
    if (c.column) check(Math.abs(s.pWidth - c.column) < 4 && s.pCentred, `reading column ${s.pWidth}px wide and centred like ChatGPT (expected ${c.column}px)`);
    if (c.bubbleRight) check(s.bubbleRight, 'question bubble right-aligned at its original width');
    if (c.darkMode) {
      const d = await out.evaluate(async () => {
        const btn = document.querySelector('[data-act="theme"]');
        for (let i = 0; i < 3 && document.documentElement.dataset.csTheme !== 'dark'; i++) btn.click();
        const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; };
        const p = document.querySelector('li[data-message-role="assistant"] p');
        const b = document.querySelector('[data-user-message-bubble]');
        const ans = [...document.querySelectorAll('li[data-message-role="assistant"] p')].find((e) => e.textContent.startsWith('Answer'));
        return { rescued: !!(ans.closest('[data-cs-c]') || b.hasAttribute('data-cs-c')), ansText: lum(getComputedStyle(ans).color), theme: document.documentElement.dataset.csTheme, text: lum(getComputedStyle(p).color), page: lum(getComputedStyle(document.body).backgroundColor), bubbleText: lum(getComputedStyle(b).color), bubbleBg: lum(getComputedStyle(b).backgroundColor) };
      });
      check(d.theme === 'dark' && d.text > 180 && d.page < 60 && d.bubbleText > 180 && d.bubbleBg < 80, `dark theme: light text on dark page and bubbles (text ${d.text | 0}, page ${d.page | 0}, bubble ${d.bubbleText | 0} on ${d.bubbleBg | 0})`);
      check(!d.rescued && d.ansText > 180, `dark: answer text and bubbles follow the theme by themselves (answer ${d.ansText | 0}${d.rescued ? ', needed rescue' : ''})`);
    }
    if (c.lightMode) {
      const d = await out.evaluate(async () => {
        const btn = document.querySelector('[data-act="theme"]');
        for (let i = 0; i < 3 && document.documentElement.dataset.csTheme !== 'light'; i++) btn.click();
        const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; };
        const p = [...document.querySelectorAll('li[data-message-role="assistant"] p')].find((e) => e.textContent.startsWith('Answer'));
        const h = document.querySelector('li[data-message-role="assistant"] h3');
        const b = document.querySelector('[data-user-message-bubble]');
        const inl = [...document.querySelectorAll('p')].find((e) => e.textContent.startsWith('Widget note'));
        const cap = [...document.querySelectorAll('p')].find((e) => e.textContent.startsWith('Secondary caption'));
        const rescued = p.hasAttribute('data-cs-c') || !!p.closest('[data-cs-c]') || (b && b.hasAttribute('data-cs-c'));
        return { rescued, inline: inl ? lum(getComputedStyle(inl).color) : null, caption: cap ? lum(getComputedStyle(cap).color) : null, theme: document.documentElement.dataset.csTheme, text: lum(getComputedStyle(p).color), head: lum(getComputedStyle(h).color), page: lum(getComputedStyle(document.body).backgroundColor), bubbleText: lum(getComputedStyle(b).color), bubbleBg: lum(getComputedStyle(b).backgroundColor) };
      });
      check(d.theme === 'light' && d.text < 80 && d.head < 80 && d.page > 200 && d.bubbleText < 80 && d.bubbleBg > 180, `light theme on a chat saved in dark: dark text on light page and bubbles (text ${d.text | 0}, heading ${d.head | 0}, page ${d.page | 0}, bubble ${d.bubbleText | 0} on ${d.bubbleBg | 0})`);
      check(!d.rescued, `answer text follows the theme by itself, without the readability safety net (${d.rescued ? 'needed rescue' : 'ok'})`);
      if (d.inline != null) check(d.inline < 80, `text whose colour ChatGPT wrote inline for dark is made readable in light (${d.inline | 0})`);
      if (d.caption != null) check(d.caption > 120 && d.caption < 170, `readable grey text is left as ChatGPT drew it (${d.caption | 0})`);
    }
    if (c.allBubbles) {
      check(s.bubbles.every((b) => b.right), `every question bubble right-aligned, short and long (${s.bubbles.map((b) => (b.right ? '→' : '←')).join(' ')})`);
      check(s.bubbles.every((b) => b.notFull), 'long questions wrap at ChatGPT\'s bubble width instead of spanning the column');
      check(s.bubbles.every((b) => b.pad === 16 && b.radius === 18), `bubbles keep ChatGPT's padding and rounded corners (${s.bubbles.map((b) => b.pad + '/' + b.radius).join(' ')})`);
    }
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
