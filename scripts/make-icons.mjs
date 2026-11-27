// Draws the extension icon (green tile, white chat bubble, download arrow) at each size with local headless Chrome.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'extension', 'icons');
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cs-icons-'));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, pipe: true, userDataDir: profile, args: ['--no-first-run'],
});
try {
  const page = await browser.newPage();
  await fs.mkdir(OUT, { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    const b64 = await page.evaluate((S) => {
      const c = document.createElement('canvas');
      c.width = c.height = S;
      const g = c.getContext('2d');
      const u = S / 128;
      g.fillStyle = '#10a37f';
      g.beginPath(); g.roundRect(0, 0, S, S, 28 * u); g.fill();
      // chat bubble
      g.fillStyle = '#fff';
      g.beginPath(); g.roundRect(18 * u, 20 * u, 92 * u, 70 * u, 20 * u); g.fill();
      g.beginPath(); g.moveTo(34 * u, 84 * u); g.lineTo(30 * u, 108 * u); g.lineTo(58 * u, 86 * u); g.closePath(); g.fill();
      // download arrow
      g.strokeStyle = '#10a37f'; g.lineCap = 'round'; g.lineJoin = 'round';
      g.lineWidth = Math.max(1.6, 11 * u);
      g.beginPath(); g.moveTo(64 * u, 34 * u); g.lineTo(64 * u, 70 * u); g.stroke();
      g.beginPath(); g.moveTo(48 * u, 56 * u); g.lineTo(64 * u, 72 * u); g.lineTo(80 * u, 56 * u); g.stroke();
      return c.toDataURL('image/png').split(',')[1];
    }, size);
    await fs.writeFile(path.join(OUT, `icon-${size}.png`), Buffer.from(b64, 'base64'));
  }
  console.log('✔ icons written to extension/icons/');
} finally {
  await browser.close();
  await fs.rm(profile, { recursive: true, force: true });
}
