// End-to-end test of the Chrome extension in your local Chrome (headless, throw-away profile, pipe only).
//   node scripts/test-extension.mjs <chatgpt-share-or-chat-url>   (TEST_OUT=dir to keep screenshots + downloads)
// Runs three passes on the page: edit + Save HTML, Markdown .zip export, and Close. After each one it checks
// that the overlay is gone and ChatGPT reloaded normally.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const URL_ = process.argv[2] || process.env.TEST_URL;
if (!URL_) {
  console.error('Usage: npm run test:ext -- <chatgpt-share-url>   (or set TEST_URL)');
  process.exit(2);
}
const OUT = process.env.TEST_OUT || (await fs.mkdtemp(path.join(os.tmpdir(), 'cs-ext-test-')));
const DL = path.join(OUT, 'downloads');
await fs.mkdir(DL, { recursive: true });
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cs-ext-profile-'));
// Downloads go to the test folder via normal Chrome settings (no CDP override, so real file names are kept).
await fs.mkdir(path.join(profile, 'Default'), { recursive: true });
await fs.writeFile(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: DL, prompt_for_download: false, directory_upgrade: true } }));
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);
let failures = 0;
const check = (ok, what) => (ok ? log('  ✔', what) : (failures++, log('  ✖', what)));

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  pipe: true,
  enableExtensions: true,
  userDataDir: profile,
  defaultViewport: { width: 1280, height: 900 },
  args: ['--no-first-run', '--no-default-browser-check', '--lang=en-US', '--window-size=1280,900'],
});
try {
  const id = await browser.installExtension(path.join(ROOT, 'extension'));
  log('extension loaded', id);

  const page = await browser.newPage();
  await page.setUserAgent((await browser.userAgent()).replace('HeadlessChrome', 'Chrome'));
  if (process.env.TEST_DARK) await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  page.on('pageerror', (e) => log('  page error:', e.message.split('\n')[0]));
  await page.goto(URL_, { waitUntil: 'networkidle2', timeout: 90000 }).catch(() => {});

  const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().startsWith(`chrome-extension://${id}/`));
  const sw = await swTarget.worker();
  // Headless Chrome cannot show the Save dialog, so save straight into the test's download folder.
  await sw.evaluate(() => chrome.storage.local.set({ askWhereToSave: false }));

  // Same as clicking the toolbar button on this tab.
  const clickExtension = () =>
    sw.evaluate(async (u) => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((t) => t.url && t.url.startsWith(u.split('#')[0]));
      await startOnTab(tab);
    }, page.url());

  async function editorFrame(timeout = 240000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const f = page.frames().find((fr) => fr.url().startsWith(`chrome-extension://${id}/sandbox.html`));
      if (f && (await f.$('.cs-bar').catch(() => null))) return f;
      if ((Date.now() - t0) % 10000 < 500) {
        const st = await page.evaluate(() => document.querySelector('[data-cs-saver]')?.getAttribute('data-cs-status')).catch(() => '?');
        log('   …', st, '| frames:', page.frames().map((fr) => fr.url().slice(0, 60)).join(' , '));
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('editor overlay never appeared');
  }
  // Chats with quizzes reload (recording clicked through them); others are handed back at once, untouched.
  let expectReload = false;
  async function backToNormal(label) {
    const t0 = Date.now();
    let reloaded = false;
    const nav = page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }).then(() => (reloaded = true), () => {});
    let st = null;
    while (Date.now() - t0 < 60000) {
      st = await page.evaluate(() => ({
        overlay: document.querySelectorAll('[data-cs-saver]').length,
        turns: document.querySelectorAll('ol[data-conversation-transcript] > li').length,
        zoom: document.documentElement.style.zoom, overflow: document.documentElement.style.overflow,
        marks: document.querySelectorAll('[data-cs-quiz]').length, guard: !!window.__csSaver,
      })).catch(() => null);
      if (st && st.overlay === 0 && st.turns > 0) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const ms = Date.now() - t0;
    if (expectReload) {
      await nav;
      await page.waitForSelector('ol[data-conversation-transcript] > li', { timeout: 60000 });
      check(reloaded && st && st.overlay === 0, `${label}: overlay gone, ChatGPT reloaded (chat has quizzes)`);
    } else {
      await new Promise((r) => setTimeout(r, 1500)); // a reload would show up by now
      check(st && st.overlay === 0 && st.turns > 0 && !reloaded && !st.zoom && !st.overflow && !st.marks,
        `${label}: back to ChatGPT in ${ms} ms without reloading, page untouched (${st && st.turns} turns${reloaded ? ', RELOADED' : ''})`);
    }
  }
  const waitForFile = async (re, timeout = 180000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const f = (await fs.readdir(DL)).find((n) => re.test(n) && !n.endsWith('.crdownload'));
      if (f) return path.join(DL, f);
      await new Promise((r) => setTimeout(r, 300));
    }
    return null;
  };

  // ---------------- pass 1: open, inspect, edit, Save HTML ----------------
  log('pass 1: click extension → editor → edit → Save HTML');
  let t = Date.now();
  await clickExtension();
  let f = await editorFrame();
  log(`  editor opened after ${((Date.now() - t) / 1000).toFixed(1)}s`);
  const info = await f.evaluate(() => ({
    turns: document.querySelectorAll('ol[data-conversation-transcript] > li').length,
    quizzes: document.querySelectorAll('[data-cs-quiz]').length,
    rail: document.querySelectorAll('.cs-rail-item').length,
    imgs: document.querySelectorAll('ol[data-conversation-transcript] img').length,
    inlined: document.querySelectorAll('ol[data-conversation-transcript] img[src^="data:"]').length,
    close: !!document.querySelector('[data-act="close"]'),
    bg: getComputedStyle(document.body).backgroundColor,
    theme: document.documentElement.dataset.csTheme,
  }));
  log('  ', JSON.stringify(info));
  check(info.turns > 0 && info.close && info.rail > 0, 'overlay shows the saver editor with Close button and question rail');
  expectReload = info.quizzes > 0;
  if (process.env.TEST_DARK) {
    const lum = (info.bg.match(/\d+/g) || []).slice(0, 3).reduce((a, b) => a + +b, 0) / 3;
    check(info.theme === 'dark' && lum < 60, `editor opens in ChatGPT's dark theme, no white flash (theme ${info.theme}, background ${info.bg})`);
  }
  check(info.imgs === info.inlined, `all ${info.imgs} images inlined for offline use`);
  await page.screenshot({ path: path.join(OUT, '1-editor.png') });

  // quizzes are recorded in the background after the editor opens
  if (info.quizzes) {
    const tq = Date.now();
    await f.waitForFunction(() => !document.querySelector('.cs-quiz-pill'), { timeout: 180000, polling: 250 });
    log(`  quizzes ready ${((Date.now() - tq) / 1000).toFixed(0)}s after the editor opened`);
  }
  // quiz still works inside the overlay
  const quiz = await f.evaluate(() => {
    const q = document.querySelector('[data-cs-quiz]');
    if (!q) return 'no quiz';
    q.querySelector('[data-d-component="radio"]').click();
    const q2 = document.querySelector(`[data-cs-quiz="${q.dataset.csQuiz}"]`);
    return [...q2.querySelectorAll('input[type=radio]')].findIndex((i) => i.checked);
  });
  check(quiz === 0 || quiz === 'no quiz', `quiz answers clickable in the overlay (${quiz})`);

  // edit: delete the first paragraph of the first answer
  const removed = await f.evaluate(() => {
    document.querySelector('[data-act="edit"]').click();
    const p = document.querySelector('li[data-message-role="assistant"] section p');
    const text = p.textContent.trim().slice(0, 40);
    const r = document.createRange();
    r.selectNodeContents(p);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    document.execCommand('delete');
    return text;
  });
  log('  deleted text:', JSON.stringify(removed));
  await page.screenshot({ path: path.join(OUT, '2-editing.png') });
  await f.evaluate(() => document.querySelector('[data-act="save"]').click());
  const htmlFile = await waitForFile(/\.html$/);
  check(!!htmlFile, `HTML saved (${htmlFile && path.basename(htmlFile)})`);
  await backToNormal('after Save HTML');
  if (htmlFile) {
    const html = await fs.readFile(htmlFile, 'utf8');
    check(!html.includes(removed), 'saved file contains the edit');
    check(!/"host":"extension"/.test(html) && !/"quizzesPending"|"pending":true/.test(html), 'saved file is standalone (no extension mode, no pending quizzes)');
    const saved = JSON.parse(html.match(/<script type="application\/json" id="cs-data">([\s\S]*?)<\/script>/)[1]);
    const recorded = saved.quizzes.filter((q) => q.P && q.H && !q.error).length;
    check(recorded === info.quizzes, `saved file has all ${info.quizzes} quizzes recorded (${recorded})`);
    if (process.env.QUIZ_TRUTH) {
      const truth = JSON.parse(await fs.readFile(process.env.QUIZ_TRUTH, 'utf8'));
      const same = truth.every((t) => {
        const q = saved.quizzes.find((x) => x.id === t.id);
        return q && JSON.stringify([q.correct, q.score, q.feedback]) === JSON.stringify([t.correct, t.score, t.feedback]);
      });
      check(same, 'quiz answers/scores/feedback identical to a slow reference recording');
    }
    const p2 = await browser.newPage();
    await p2.goto(pathToFileURL(htmlFile).href, { waitUntil: 'load' });
    const s = await p2.evaluate(() => ({
      bar: !!document.querySelector('.cs-bar'),
      close: !!document.querySelector('[data-act="close"]'),
      turns: document.querySelectorAll('ol[data-conversation-transcript] > li').length,
    }));
    check(s.bar && !s.close && s.turns === info.turns, `saved file opens offline with the editor (${s.turns} turns, no Close button)`);
    await p2.close();
  }

  // ---------------- pass 2: Markdown zip ----------------
  log('pass 2: click extension → Markdown (.zip)');
  t = Date.now();
  await clickExtension();
  f = await editorFrame();
  log(`  editor opened after ${((Date.now() - t) / 1000).toFixed(1)}s`);
  const pendingAtClick = await f.evaluate(() => {
    const pending = !!document.querySelector('.cs-quiz-pill');
    document.querySelector('[data-act="md-menu"]').click();
    document.querySelector('[data-act="md-zip"]').click();
    return pending;
  });
  log(`  pressed Markdown ${pendingAtClick ? 'while quizzes were still recording (save waits for them)' : 'after quizzes were ready'}`);
  const zipFile = await waitForFile(/\.zip$/);
  check(!!zipFile, `Markdown zip saved (${zipFile && path.basename(zipFile)}, ${zipFile ? ((await fs.stat(zipFile)).size / 1024).toFixed(0) : 0} KB)`);
  await backToNormal('after Markdown');

  // ---------------- pass 3: Close ----------------
  log('pass 3: click extension → Close');
  await clickExtension();
  f = await editorFrame();
  await f.evaluate(() => document.querySelector('[data-act="close"]').click());
  await backToNormal('after Close');
  await page.screenshot({ path: path.join(OUT, '3-back-to-chatgpt.png') });
} finally {
  await browser.close();
  await fs.rm(profile, { recursive: true, force: true });
}
log(failures ? `✖ ${failures} check(s) failed` : '✔ all checks passed', '— screenshots & downloads in', OUT);
process.exit(failures ? 1 : 0);
