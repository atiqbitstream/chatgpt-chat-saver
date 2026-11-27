// Builds the downloadable release zip: dist/chatgpt-chat-saver-extension-v<version>.zip
//   npm run pack:ext
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-extension.mjs')], { stdio: 'inherit' });
const { version } = JSON.parse(await fs.readFile(path.join(ROOT, 'extension', 'manifest.json'), 'utf8'));
const DIST = path.join(ROOT, 'dist');
const out = path.join(DIST, `chatgpt-chat-saver-extension-v${version}.zip`);
await fs.mkdir(DIST, { recursive: true });
await fs.rm(out, { force: true });
// Zip the folder itself, so unzipping gives one "chatgpt-chat-saver" folder to pick in "Load unpacked".
const stage = path.join(DIST, 'chatgpt-chat-saver');
await fs.rm(stage, { recursive: true, force: true });
await fs.cp(path.join(ROOT, 'extension'), stage, { recursive: true, filter: (p) => !p.endsWith('.DS_Store') });
execFileSync('zip', ['-qr9', out, 'chatgpt-chat-saver'], { cwd: DIST });
await fs.rm(stage, { recursive: true, force: true });
console.log(`✔ ${path.relative(ROOT, out)} (${((await fs.stat(out)).size / 1024).toFixed(0)} KB)`);
