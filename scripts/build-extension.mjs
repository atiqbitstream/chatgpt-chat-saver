// Copies the shared saver code (src/) into extension/lib/ so the extension folder can be loaded unpacked.
// Run after changing anything in src/:  npm run build:ext   (then click ↻ on the extension in chrome://extensions)
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIB = path.join(ROOT, 'extension', 'lib');
const FILES = ['capture.js', 'page.js', 'editor.js', 'editor.css'];

await fs.mkdir(LIB, { recursive: true });
for (const f of FILES) {
  const src = await fs.readFile(path.join(ROOT, 'src', f), 'utf8');
  await fs.writeFile(path.join(LIB, f), `/* Generated from src/${f} by scripts/build-extension.mjs — edit the source, not this copy. */\n${src}`);
}
console.log(`✔ Copied ${FILES.join(', ')} → extension/lib/`);
