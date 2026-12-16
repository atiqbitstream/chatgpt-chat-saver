#!/usr/bin/env node
// Save a ChatGPT share link as one self-contained, offline, editable HTML file that looks exactly like ChatGPT.
//
//   node save-chat.mjs <share-url> [--out DIR] [--md] [--name NAME] [--show] [--verbose]
//
// Privacy: uses YOUR locally installed Google Chrome, headless, with a brand-new throw-away profile,
// controlled over a pipe (no debugging port is opened, so nothing else can attach to it).
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';
import './src/page.js'; // defines globalThis.csPage (shared with the Chrome extension)

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = (f) => path.join(HERE, 'src', f);

// ------------------------------------------------------------------ args
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name, def) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};
const url = argv.find((a) => /^https?:\/\//.test(a));
const localFile = !url && argv.find((a) => /\.html?$/i.test(a) && fsSync.existsSync(a));
if ((!url && !localFile) || flag('-h') || flag('--help')) {
  console.log(`Usage:
  node save-chat.mjs <chatgpt-share-url> [options]   Save a shared chat as an offline HTML file
  node save-chat.mjs <saved.html> --md               Markdown from a saved (maybe edited) HTML file
  node save-chat.mjs <saved.html> --upgrade          Refresh the embedded viewer/editor code

Options:
  --out DIR       Output folder (default: ./saved, or next to <saved.html>)
  --name NAME     File name without extension (default: from the chat title)
  --md            Also write Markdown (+ images folder, Mermaid diagrams)
  --no-mermaid    Keep flow diagrams as plain text in the Markdown
  --no-quiz       Skip recording interactive quiz states (faster)
  --show          Show the Chrome window while capturing (debug)
  --chrome PATH   Path to the Chrome/Chromium executable
  --verbose       Print progress details`);
  process.exit(url || localFile ? 0 : 1);
}
if (url) {
  const u = new URL(url);
  if (!/(^|\.)chatgpt\.com$|(^|\.)chat\.openai\.com$/.test(u.hostname) || !u.pathname.startsWith('/share/')) {
    console.error('✖ That does not look like a ChatGPT share link (expected https://chatgpt.com/share/…).');
    process.exit(1);
  }
}
const OUT = path.resolve(opt('--out', localFile ? path.dirname(localFile) : 'saved'));
const VERBOSE = flag('--verbose');
const log = (...a) => console.log(...a);
const vlog = (...a) => VERBOSE && console.log('  ·', ...a);

function findChrome() {
  const explicit = opt('--chrome', process.env.CHROME_PATH);
  const candidates = [
    explicit,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  const hit = candidates.find((p) => fsSync.existsSync(p));
  if (!hit) throw new Error('Google Chrome not found. Pass --chrome /path/to/chrome');
  return hit;
}

const { slugify, buildPage, escScript } = globalThis.csPage;

async function fetchImages(urls) {
  const map = new Map();
  let i = 0;
  const worker = async () => {
    while (i < urls.length) {
      const src = urls[i++];
      try {
        const res = await fetch(src, { headers: { 'User-Agent': 'Mozilla/5.0 chatgpt-share-saver' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const type = (res.headers.get('content-type') || 'image/png').split(';')[0];
        const buf = Buffer.from(await res.arrayBuffer());
        map.set(src, `data:${type};base64,${buf.toString('base64')}`);
        vlog('image', (buf.length / 1024).toFixed(0) + ' KB', src.slice(0, 70));
      } catch (e) {
        console.warn(`  ! could not download image (kept online link): ${src.slice(0, 80)} — ${e.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return map;
}

// Launch the user's local Chrome: headless, throw-away profile, pipe transport (no debugging port).
async function launch() {
  const chrome = findChrome();
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'chatgpt-share-saver-'));
  vlog('chrome', chrome);
  vlog('temporary profile', profile);
  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: !flag('--show'),
    pipe: true,
    userDataDir: profile,
    defaultViewport: { width: 1280, height: 900 },
    args: ['--no-first-run', '--no-default-browser-check', '--disable-extensions', '--lang=en-US', '--window-size=1280,900'],
  });
  const close = async () => {
    await browser.close().catch(() => {});
    await fs.rm(profile, { recursive: true, force: true });
  };
  return { browser, close };
}

async function readEditor() {
  const [js, css] = await Promise.all([fs.readFile(SRC('editor.js'), 'utf8'), fs.readFile(SRC('editor.css'), 'utf8')]);
  return { js: escScript(js), css };
}

async function writeMarkdown(browser, htmlPath, base) {
  log('→ Converting to Markdown…');
  const p = await browser.newPage();
  await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await p.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
  const res = await p.evaluate((mermaid) => window.__csExportMarkdown({ assets: true, mermaid }), !flag('--no-mermaid'));
  const dir = path.dirname(htmlPath);
  let md = res.md;
  for (const a of res.assets) {
    // Asset paths inside the markdown use the title slug; rename them to the chosen base name.
    const name = a.name.replace(`${res.slug}-assets/`, `${base}-assets/`);
    md = md.split(`./${a.name}`).join(`./${name}`);
    await fs.mkdir(path.join(dir, path.dirname(name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), Buffer.from(a.base64, 'base64'));
  }
  const mdPath = path.join(dir, `${base}.md`);
  await fs.writeFile(mdPath, md);
  log(`✔ MD    ${mdPath}  (+ ${res.assets.length} images in ${base}-assets/)`);
}

// Swap the embedded viewer/editor code of an already saved file for the current version.
async function upgrade(file) {
  let html = await fs.readFile(file, 'utf8');
  if (!html.includes('id="cs-editor-js"')) throw new Error(`${file} was not made by chatgpt-share-saver`);
  const { js, css } = await readEditor();
  html = html.replace(/(<script id="cs-editor-js">)[\s\S]*?(<\/script>\s*<\/body>)/, (m, a, b) => `${a}\n${js}\n${b}`);
  html = html.replace(/(<style id="cs-editor-css">)[\s\S]*?(<\/style>)/, (m, a, b) => `${a}\n${css}\n${b}`);
  await fs.writeFile(file, html);
  log(`✔ Upgraded viewer/editor in ${file}`);
}

async function saveFromUrl() {
  const t0 = Date.now();
  log(`→ Opening ${url}`);
  const { browser, close } = await launch();
  try {
    const page = await browser.newPage();
    const ua = (await browser.userAgent()).replace('HeadlessChrome', 'Chrome');
    await page.setUserAgent(ua);
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    if (VERBOSE) page.on('console', (m) => m.text().startsWith('[capture]') && vlog(m.text()));
    const resp = await page.goto(url, { waitUntil: 'networkidle2', timeout: 90000 }).catch((e) => {
      if (/timeout/i.test(e.message)) return null; // long-polling pages never go fully idle; carry on
      throw e;
    });
    if (resp && resp.status() >= 400) throw new Error(`ChatGPT answered HTTP ${resp.status()} — is the link public and still shared?`);

    log('→ Capturing conversation (exact ChatGPT markup + styles; recording quizzes takes a minute)…');
    const captureSrc = await fs.readFile(SRC('capture.js'), 'utf8');
    const expr = `(${captureSrc.replace(/^[\s\S]*?(async function captureChatGPTShare)/, '$1')})(${JSON.stringify({ verbose: VERBOSE, quiz: !flag('--no-quiz') })})`;
    let data;
    for (let attempt = 1; ; attempt++) {
      try {
        data = await page.evaluate(expr);
        break;
      } catch (e) {
        // The share page sometimes re-navigates itself while booting; just start over on the new document.
        if (attempt < 4 && /context was destroyed|navigation|detached/i.test(e.message)) {
          vlog(`page re-navigated (${e.message.split('\n')[0]}), retrying…`);
          await page.waitForNetworkIdle({ idleTime: 1000, timeout: 30000 }).catch(() => {});
          continue;
        }
        throw e;
      }
    }
    log(`  ${data.stats.messages} messages · ${data.stats.quizzes} interactive quizzes · ${data.stats.cssKept} CSS rules kept (${data.stats.cssDropped} unused dropped)`);
    for (const q of data.quizzes) if (q.error) console.warn(`  ! quiz ${q.id} could not be recorded: ${q.error}`);

    log(`→ Downloading ${data.imageUrls.length} images for offline use…`);
    const images = await fetchImages(data.imageUrls);
    const fonts = await fetchImages(data.fontUrls || []);

    const { html: out, title } = buildPage({ data, images, fonts, editor: await readEditor() });
    await fs.mkdir(OUT, { recursive: true });
    const base = opt('--name', slugify(title));
    const htmlPath = path.join(OUT, `${base}.html`);
    await fs.writeFile(htmlPath, out);
    log(`✔ HTML  ${htmlPath}  (${(Buffer.byteLength(out) / 1024 / 1024).toFixed(2)} MB)`);
    if (flag('--md')) await writeMarkdown(browser, htmlPath, base);
    log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s. Open the HTML in any browser — it works offline.`);
  } finally {
    await close();
  }
}

async function main() {
  if (url) return saveFromUrl();
  const file = path.resolve(localFile);
  if (flag('--upgrade')) await upgrade(file);
  if (flag('--md')) {
    const { browser, close } = await launch();
    try {
      await writeMarkdown(browser, file, opt('--name', path.basename(file).replace(/\.html?$/i, '')));
    } finally {
      await close();
    }
  }
  if (!flag('--upgrade') && !flag('--md')) log('Nothing to do: add --md and/or --upgrade.');
}

main().catch((e) => {
  console.error('✖', e.message);
  process.exit(1);
});
