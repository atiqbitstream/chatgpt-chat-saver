#!/usr/bin/env node
// Builds index.html for a folder of saved chats, so a static host (Cloudflare, GitHub Pages, Netlify…) opens a
// clickable list at the bare address instead of "not found".
//   node scripts/make-index.mjs <folder> [--title "My chats"] [--md]
// Lists every .html chat (plus .md with --md) in the folder and its subfolders (newest first) with title, date and size.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const dir = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--title');
const ti = args.indexOf('--title');
const withMd = args.includes('--md');
const heading = ti >= 0 && args[ti + 1] ? args[ti + 1] : 'My ChatGPT chats';
if (!dir || !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
  console.error('usage: node scripts/make-index.mjs <folder-with-saved-chats> [--title "My chats"]');
  process.exit(1);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const unesc = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]);
const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else if ((withMd ? /\.(html?|md)$/i : /\.html?$/i).test(e.name) && !(d === dir && /^index\.html?$/i.test(e.name))) out.push(p);
  }
  return out;
}

const chats = walk(dir).map((file) => {
  const stat = fs.statSync(file);
  // read just the start: titles and capture dates sit near the top
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(Math.min(stat.size, 256 * 1024));
  fs.readSync(fd, buf, 0, buf.length, 0);
  fs.closeSync(fd);
  const head = buf.toString('utf8');
  const isMd = /\.md$/i.test(file);
  // The file name is the label (you may have renamed it); the chat's own title is shown too when it differs.
  // When both say the same words, the chat title wins for its nicer capitalisation ("GPU", not "gpu").
  let chatTitle = isMd ? (head.match(/^#\s+(.+)$/m) || [])[1] : (head.match(/<title>([^<]*)<\/title>/i) || [])[1];
  chatTitle = chatTitle ? unesc(chatTitle.trim()) : '';
  const fromName = path.basename(file).replace(/\.[^.]+$/, '').replace(/[-_\s]+/g, ' ').trim();
  const words = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const same = chatTitle && words(chatTitle) === words(fromName);
  const title = same ? chatTitle : fromName.charAt(0).toUpperCase() + fromName.slice(1);
  const note = chatTitle && !same ? chatTitle : '';
  const captured = (fs.readFileSync(file, 'utf8').match(/"capturedAt"\s*:\s*"([^"]+)"/) || [])[1];
  const date = new Date(captured || stat.mtime);
  return { href: path.relative(dir, file).split(path.sep).map(encodeURIComponent).join('/'), title, note, date, size: stat.size, kind: isMd ? 'Markdown' : 'HTML' };
}).sort((a, b) => b.date - a.date);

const rows = chats.map((c) => `<li><a href="${esc(c.href)}"><span class="t">${esc(c.title)}${c.note ? `<small>${esc(c.note)}</small>` : ''}</span><span class="m">${c.date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} · ${kb(c.size)}${c.kind === 'Markdown' ? ' · Markdown' : ''}</span></a></li>`).join('\n');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>${esc(heading)}</title>
<style>
:root{--bg:#fff;--fg:#0d0d0d;--mut:#6b6b6b;--card:#f4f4f4;--hov:#ececec;--line:#e5e5e5}
@media (prefers-color-scheme:dark){:root{--bg:#212121;--fg:#ececec;--mut:#a0a0a0;--card:#2f2f2f;--hov:#3a3a3a;--line:#3a3a3a}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,Arial,sans-serif}
main{max-width:48rem;margin:0 auto;padding:48px 20px}
h1{font-size:28px;font-weight:600;margin:0 0 4px}
p{color:var(--mut);margin:0 0 24px}
input{width:100%;padding:12px 16px;border-radius:24px;border:1px solid var(--line);background:var(--card);color:var(--fg);font:inherit;margin-bottom:16px;outline:none}
input:focus{border-color:var(--mut)}
ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}
a{display:flex;justify-content:space-between;gap:16px;align-items:baseline;padding:14px 18px;border-radius:14px;background:var(--card);color:inherit;text-decoration:none}
a:hover,a:focus-visible{background:var(--hov)}
.t{font-weight:500;overflow-wrap:anywhere}
.t small{display:block;font-weight:400;font-size:13px;color:var(--mut)}
.m{color:var(--mut);font-size:13px;white-space:nowrap}
@media (max-width:560px){a{flex-direction:column;gap:2px}}
#none{display:none;color:var(--mut);text-align:center;padding:24px}
</style>
</head>
<body>
<main>
<h1>${esc(heading)}</h1>
<p>${chats.length} saved chat${chats.length === 1 ? '' : 's'}</p>
${chats.length > 6 ? '<input id="q" type="search" placeholder="Search chats…" aria-label="Search chats" autofocus>' : ''}
<ul id="list">
${rows}
</ul>
<div id="none">No chats match.</div>
</main>
<script>
const q = document.getElementById('q');
if (q) q.addEventListener('input', () => {
  const v = q.value.trim().toLowerCase(); let shown = 0;
  for (const li of document.querySelectorAll('#list li')) { const ok = li.textContent.toLowerCase().includes(v); li.hidden = !ok; shown += ok; }
  document.getElementById('none').style.display = shown ? 'none' : 'block';
});
</script>
</body>
</html>
`;
fs.writeFileSync(path.join(dir, 'index.html'), html);
console.log(`✔ ${path.join(dir, 'index.html')} — ${chats.length} chat${chats.length === 1 ? '' : 's'} listed`);
