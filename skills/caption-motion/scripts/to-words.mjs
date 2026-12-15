#!/usr/bin/env node
// Convert SRT / VTT / Whisper JSON / word-timestamp JSON into a caption spec
// ({ template, width, height, words:[{word,start,end}], chunks:[{words:[i], lines:[[i]]}] }).
//
// Usage:
//   node scripts/to-words.mjs <input.srt|.vtt|.json> --out examples/my-captions.json
//        [--template pop|karaoke|boxed|minimal] [--vertical | --landscape | --width 1080 --height 1920]
//        [--max-words 3] [--max-chars 14] [--max-lines 2] [--pause 0.45] [--offset 0]
//        [--merge base-spec.json]   (copy styling fields from an existing spec)
//
// SRT/VTT cues are split into words; each word gets a slice of the cue proportional to its length.
// Whisper JSON: uses segments[].words (or top-level words) when present, otherwise distributes like SRT.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const g = {};
new Function('globalThis', readFileSync(resolve(here, '../templates/captions-core.js'), 'utf8'))(g);
const CC = g.CaptionCore;

function parseArgs(argv) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith('--')) { a._.push(k); continue; }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) a[k.slice(2)] = true;
    else { a[k.slice(2)] = next; i++; }
  }
  return a;
}

const tc = s => {
  const m = s.trim().replace(',', '.').match(/(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)/);
  if (!m) return NaN;
  return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
};

// spread a cue's text across [start, end], weighting by word length (+ a small constant per word)
function distribute(text, start, end) {
  const ws = text.replace(/<[^>]+>/g, '').replace(/\{[^}]+\}/g, '').split(/\s+/).filter(Boolean);
  if (!ws.length) return [];
  const weights = ws.map(w => w.replace(/[^\p{L}\p{N}]/gu, '').length + 2 + (/[.,!?;:]$/.test(w) ? 1.5 : 0));
  const total = weights.reduce((a, b) => a + b, 0);
  let t = start;
  return ws.map((word, i) => {
    const d = ((end - start) * weights[i]) / total;
    const w = { word, start: +t.toFixed(3), end: +(t + d * 0.94).toFixed(3) };
    t += d;
    if (i === ws.length - 1) w.brk = true; // cue boundary = chunk boundary
    return w;
  });
}

function parseSrt(src) {
  const words = [];
  for (const block of src.replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n').filter(l => l.trim() && l.trim() !== 'WEBVTT');
    const ti = lines.findIndex(l => l.includes('-->'));
    if (ti < 0) continue;
    const [a, b] = lines[ti].split('-->');
    const text = lines.slice(ti + 1).join(' ');
    words.push(...distribute(text, tc(a), tc(b.split(/\s+/).filter(Boolean)[0])));
  }
  return words;
}

function parseJson(data) {
  if (Array.isArray(data)) {
    if (data.length && (data[0].word !== undefined || data[0].text !== undefined) && data[0].start !== undefined && !data[0].words) return data;
    data = { segments: data };
  }
  if (Array.isArray(data.words) && data.words.length) return data.words;
  if (Array.isArray(data.segments)) {
    const out = [];
    for (const s of data.segments) {
      if (Array.isArray(s.words) && s.words.length) out.push(...s.words);
      else if (s.text) out.push(...distribute(s.text, Number(s.start), Number(s.end)));
    }
    return out;
  }
  if (Array.isArray(data.chunks)) return data.chunks.map(c => ({ word: c.text, start: c.timestamp[0], end: c.timestamp[1] })); // transformers.js
  throw new Error('Unrecognised JSON: expected [{word,start,end}], Whisper {segments:[{words}]} or {words:[...]}');
}

const args = parseArgs(process.argv.slice(2));
const input = args._[0];
if (!input) {
  console.error('Usage: node scripts/to-words.mjs <input.srt|.vtt|.json> --out spec.json [--template pop] [--vertical|--landscape] [--max-words N --max-chars N --max-lines N --pause S --offset S --merge base.json]');
  process.exit(1);
}
const src = readFileSync(resolve(input), 'utf8');
const ext = extname(input).toLowerCase();
let raw = ext === '.srt' || ext === '.vtt' || /-->/.test(src.slice(0, 400)) ? parseSrt(src) : parseJson(JSON.parse(src));
let words = CC.normalizeWords(raw);
const offset = Number(args.offset || 0);
if (offset) words = words.map(w => ({ ...w, start: w.start + offset, end: w.end + offset }));

const base = args.merge ? JSON.parse(readFileSync(resolve(args.merge), 'utf8')) : {};
const template = args.template || base.template || 'pop';
let width = Number(args.width || base.width || 1080), height = Number(args.height || base.height || 1920);
if (args.landscape) { width = 1920; height = 1080; }
if (args.vertical) { width = 1080; height = 1920; }

const opts = CC.chunkDefaults(template, width, height);
if (args['max-words']) opts.maxWords = Number(args['max-words']);
if (args['max-chars']) opts.maxCharsPerLine = Number(args['max-chars']);
if (args['max-lines']) opts.maxLines = Number(args['max-lines']);
if (args.pause) opts.pause = Number(args.pause);
const chunks = CC.chunkWords(words, opts).map(c => ({ words: c.words, lines: c.lines }));
words = words.map(w => ({ word: w.word, start: +w.start.toFixed(3), end: +w.end.toFixed(3) }));

const spec = { ...base, template, width, height, words, chunks };
delete spec.duration;
const json = JSON.stringify(spec, null, 2)
  .replace(/\{\s+"word": ("(?:[^"\\]|\\.)*"),\s+"start": ([\d.]+),\s+"end": ([\d.]+)\s+\}/g, '{"word":$1,"start":$2,"end":$3}')
  .replace(/\[\s+([\d,\s]+?)\s+\]/g, (m, inner) => '[' + inner.replace(/\s+/g, '') + ']');

if (args.out) {
  mkdirSync(dirname(resolve(args.out)), { recursive: true });
  writeFileSync(resolve(args.out), json + '\n');
  const last = words[words.length - 1];
  console.log(`Wrote ${args.out}: ${words.length} words, ${chunks.length} chunks, ${last ? last.end.toFixed(2) : 0}s, template ${template} ${width}x${height}`);
  chunks.forEach(c => console.log('  | ' + c.lines.map(l => l.map(i => words[i].word).join(' ')).join(' / ')));
} else process.stdout.write(json + '\n');
