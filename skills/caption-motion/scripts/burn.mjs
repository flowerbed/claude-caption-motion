#!/usr/bin/env node
// Burn animated captions onto a video.
//
//   node scripts/burn.mjs --video talk.mp4 --spec captions.json --out out/talk-captioned.mp4
//        [--template pop|karaoke|boxed|minimal]   (default: spec.template, else pop)
//        [--captions out/captions.mov]             (skip rendering, use an existing alpha overlay)
//        [--offset 0]                              (delay the captions by N seconds)
//        [--fps 30] [--crf 18] [--keep]            (--keep leaves the intermediate .mov on disk)
//
// Without --captions it first renders a transparent ProRes 4444 overlay at the video's own size
// (via render.mjs --alpha), then composites it with ffmpeg's overlay filter and copies the audio.

import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { resolve, dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (!argv[i].startsWith('--')) continue;
  const n = argv[i + 1];
  if (n === undefined || n.startsWith('--')) args[argv[i].slice(2)] = true; else { args[argv[i].slice(2)] = n; i++; }
}
if (!args.video || !args.out || (!args.spec && !args.captions)) {
  console.error('Usage: node scripts/burn.mjs --video in.mp4 --spec captions.json --out out.mp4 [--template pop] [--captions overlay.mov] [--offset 0] [--fps 30] [--crf 18] [--keep]');
  process.exit(1);
}
const run = (cmd, a) => {
  const r = spawnSync(cmd, a, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
  if (r.status !== 0) { console.error(`${cmd} failed`); process.exit(r.status || 1); }
  return r.stdout;
};

const video = resolve(args.video);
const out = resolve(args.out);
mkdirSync(dirname(out), { recursive: true });
const probe = JSON.parse(run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate:format=duration', '-of', 'json', video]));
const { width, height, r_frame_rate } = probe.streams[0];
const [fn, fd] = r_frame_rate.split('/').map(Number);
const fps = Number(args.fps || Math.round((fn / (fd || 1)) * 100) / 100 || 30);
console.log(`video ${width}x${height} @ ${fps}fps, ${Number(probe.format.duration).toFixed(2)}s`);

let captions = args.captions ? resolve(args.captions) : null;
let temp = false;
if (!captions) {
  const spec = JSON.parse(readFileSync(resolve(args.spec), 'utf8'));
  const template = args.template || spec.template || 'pop';
  const page = join(here, '..', 'templates', `${template}.html`);
  if (!existsSync(page)) { console.error(`Unknown template "${template}"`); process.exit(1); }
  captions = out.replace(/\.[^.]+$/, '') + '.captions.mov';
  temp = !args.keep;
  console.log(`rendering ${template} captions -> ${basename(captions)}`);
  const r = spawnSync('node', [join(here, 'render.mjs'), '--page', page, '--spec', resolve(args.spec), '--out', captions, '--alpha',
    '--width', String(width), '--height', String(height), '--fps', String(fps)], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status || 1);
}

const offset = Number(args.offset || 0);
console.log('compositing...');
run('ffmpeg', ['-y', '-loglevel', 'error', '-i', video, '-itsoffset', String(offset), '-i', captions,
  '-filter_complex', `[1:v]scale=${width}:${height},format=yuva444p[c];[0:v][c]overlay=0:0:eof_action=pass:format=auto,format=yuv420p[v]`,
  '-map', '[v]', '-map', '0:a?', '-c:v', 'libx264', '-crf', String(args.crf || 18), '-preset', 'medium', '-c:a', 'copy', '-movflags', '+faststart', out]);
if (temp) rmSync(captions, { force: true });
console.log(`Wrote ${out}`);
