#!/usr/bin/env node
// Deterministic HTML -> video renderer.
// The page must define window.MG = { ready?: Promise, duration?: number, seek(t: seconds) }.
// The JSON spec is exposed to the page as window.__SPEC__ before any script runs.
//
// Usage:
//   node render.mjs --page template.html --spec spec.json --out out.mp4
//        [--width 1920] [--height 1080] [--fps 30] [--duration 5] [--alpha] [--still 1.2]
//
// --alpha writes a ProRes 4444 .mov with a transparent background (for overlays in Premiere / Resolve).
// --still T writes a single PNG of time T instead of a video (handy for previews).
// .gif output is supported (palette-optimised, half resolution recommended).

import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname, extname } from 'node:path';
import { pathToFileURL } from 'node:url';

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith('--')) continue;
    const key = k.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) a[key] = true;
    else { a[key] = next; i++; }
  }
  return a;
}

const args = parseArgs(process.argv.slice(2));
if (!args.page || !args.out) {
  console.error('Usage: node render.mjs --page template.html --spec spec.json --out out.mp4 [--width 1920 --height 1080 --fps 30 --duration 5 --alpha --still T]');
  process.exit(1);
}

const page = resolve(args.page);
const out = resolve(args.out);
const spec = args.spec ? JSON.parse(readFileSync(resolve(args.spec), 'utf8')) : {};
if (args.width) spec.width = Number(args.width);
if (args.height) spec.height = Number(args.height);
const width = Number(spec.width || 1920);
const height = Number(spec.height || 1080);
const fps = Number(args.fps || spec.fps || 30);
const alpha = Boolean(args.alpha || spec.alpha);
spec.alpha = alpha;
spec.specDir = args.spec ? pathToFileURL(dirname(resolve(args.spec)) + '/').href : null;

if (!existsSync(page)) { console.error(`Page not found: ${page}`); process.exit(1); }
mkdirSync(dirname(out), { recursive: true });

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
const tab = await ctx.newPage();
tab.on('console', m => { if (m.type() === 'error') console.error('[page]', m.text()); });
tab.on('pageerror', e => console.error('[page error]', e.message));
await tab.addInitScript(s => { window.__SPEC__ = s; }, spec);
await tab.goto(pathToFileURL(page).href);
await tab.waitForFunction(() => window.MG && typeof window.MG.seek === 'function', null, { timeout: 15000 });
await tab.evaluate(async () => { if (window.MG.ready) await window.MG.ready; await document.fonts.ready; });

const duration = Number(args.duration || spec.duration || (await tab.evaluate(() => window.MG.duration)) || 5);

async function frameAt(t) {
  await tab.evaluate(async t => { await window.MG.seek(t); }, t);
  return tab.screenshot({ type: 'png', omitBackground: alpha });
}

if (args.still !== undefined) {
  const t = args.still === true ? duration / 2 : Number(args.still);
  const buf = await frameAt(t);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(out, buf);
  await browser.close();
  console.log(`Wrote still ${out} (t=${t}s)`);
  process.exit(0);
}

const ext = extname(out).toLowerCase();
let ffArgs = ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-'];
if (alpha || ext === '.mov') {
  ffArgs.push('-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', alpha ? 'yuva444p10le' : 'yuv444p10le', '-vendor', 'apl0');
} else if (ext === '.gif') {
  ffArgs.push('-vf', 'split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', '-loop', '0');
} else if (ext === '.webm') {
  ffArgs.push('-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '30');
} else {
  ffArgs.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '16', '-preset', 'medium', '-movflags', '+faststart');
}
ffArgs.push(out);

const ff = spawn('ffmpeg', ffArgs, { stdio: ['pipe', 'inherit', 'inherit'] });
const ffDone = new Promise((res, rej) => ff.on('close', c => (c === 0 ? res() : rej(new Error(`ffmpeg exited ${c}`)))));

const total = Math.max(1, Math.round(duration * fps));
const started = Date.now();
for (let i = 0; i < total; i++) {
  const buf = await frameAt(i / fps);
  if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
  if (process.stdout.isTTY && i % 10 === 0) process.stdout.write(`\rframe ${i + 1}/${total}`);
}
ff.stdin.end();
await ffDone;
await browser.close();
console.log(`${process.stdout.isTTY ? '\n' : ''}Wrote ${out} (${total} frames, ${width}x${height}@${fps}, ${((Date.now() - started) / 1000).toFixed(1)}s)`);
