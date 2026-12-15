// captions-core.js — shared caption engine: word normalising, chunking, layout, timing.
// Used by every template in the browser AND by scripts/to-words.mjs in Node (via globalThis.CaptionCore).
(function (root) {
  // Per-template chunking defaults, by orientation.
  const CHUNK_DEFAULTS = {
    pop:      { v: { maxWords: 3, maxCharsPerLine: 14, maxLines: 2 }, h: { maxWords: 3, maxCharsPerLine: 20, maxLines: 1 } },
    karaoke:  { v: { maxWords: 6, maxCharsPerLine: 20, maxLines: 2 }, h: { maxWords: 7, maxCharsPerLine: 30, maxLines: 2 } },
    boxed:    { v: { maxWords: 4, maxCharsPerLine: 14, maxLines: 2 }, h: { maxWords: 5, maxCharsPerLine: 24, maxLines: 2 } },
    minimal:  { v: { maxWords: 12, maxCharsPerLine: 28, maxLines: 2 }, h: { maxWords: 16, maxCharsPerLine: 42, maxLines: 2 } },
  };
  const PAUSE = 0.45; // a silence longer than this starts a new chunk

  function chunkDefaults(template, width, height) {
    const t = CHUNK_DEFAULTS[template] || CHUNK_DEFAULTS.pop;
    return Object.assign({ pause: PAUSE, breakOnPunctuation: true }, (height || 1920) > (width || 1080) ? t.v : t.h);
  }

  function normalizeWords(list) {
    return (list || [])
      .map(w => ({
        word: String(w.word ?? w.text ?? w.w ?? '').trim(),
        start: Number(w.start ?? w.s ?? w.from ?? 0),
        end: Number(w.end ?? w.e ?? w.to ?? 0),
        ...(w.brk ? { brk: true } : {}),
      }))
      .filter(w => w.word.length)
      .map(w => (w.end > w.start ? w : Object.assign(w, { end: w.start + 0.25 })))
      .sort((a, b) => a.start - b.start);
  }

  // Words that read badly at the end of a line / chunk ("the / algorithm").
  const WEAK = new Set(['a', 'an', 'the', 'to', 'of', 'and', 'or', 'but', 'in', 'on', 'at', 'for', 'with', 'from', 'by', 'my', 'your', 'our', 'their', 'his', 'her', 'its', 'this', 'that', 'is', 'are', 'was', 'i', "i'm", 'we', 'you', 'it', "it's", 'if', 'so', 'as', 'not']);
  const weakEnd = w => WEAK.has(w.word.toLowerCase().replace(/[^a-z']/g, ''));
  const charLen = (words, idx) => idx.reduce((s, i) => s + words[i].word.length, 0) + Math.max(0, idx.length - 1);

  // Partition idx into k contiguous pieces, minimising the longest piece (+ penalties for weak endings).
  function bestPartition(words, idx, k, maxWords, maxChars) {
    const n = idx.length;
    const memo = new Map();
    const go = (from, left) => {
      const key = from * 100 + left;
      if (memo.has(key)) return memo.get(key);
      let best = null;
      if (left === 1) {
        const piece = idx.slice(from);
        const c = charLen(words, piece);
        best = piece.length <= maxWords && c <= maxChars ? { cost: c, parts: [piece] } : null;
      } else {
        for (let to = from + 1; to <= n - left + 1; to++) {
          const piece = idx.slice(from, to);
          const c = charLen(words, piece);
          if (piece.length > maxWords || c > maxChars) break;
          const rest = go(to, left - 1);
          if (!rest) continue;
          const pen = weakEnd(words[piece[piece.length - 1]]) ? 6 : 0;
          const cost = Math.max(c + pen, rest.cost);
          if (!best || cost < best.cost) best = { cost, parts: [piece, ...rest.parts] };
        }
      }
      memo.set(key, best);
      return best;
    };
    return go(0, k);
  }

  // Split a chunk's words into balanced lines.
  function splitLines(words, idx, maxCharsPerLine, maxLines) {
    if (maxLines <= 1 || charLen(words, idx) <= maxCharsPerLine || idx.length < 2) return [idx];
    const r = bestPartition(words, idx, 2, Infinity, Infinity);
    return r ? r.parts : [idx];
  }

  // Group words into on-screen chunks. Returns [{ words:[idx], lines:[[idx]], start, end }]
  // 1) split into phrases at hard breaks (sentence ends, commas, pauses, cue ends)
  // 2) split each phrase into the fewest balanced chunks that fit maxWords / maxCharsPerLine*maxLines
  function chunkWords(words, opts = {}) {
    const o = Object.assign({ maxWords: 3, maxCharsPerLine: 16, maxLines: 2, pause: PAUSE, breakOnPunctuation: true }, opts);
    const cap = o.maxCharsPerLine * o.maxLines;
    const phrases = [];
    let cur = [];
    words.forEach((w, i) => {
      const prev = words[i - 1];
      if (cur.length && prev && w.start - prev.end > o.pause) { phrases.push(cur); cur = []; }
      cur.push(i);
      const hard = w.brk || (o.breakOnPunctuation && (/[.!?…]["')\]]*$/.test(w.word) || (/[,;:—–]["')\]]*$/.test(w.word) && cur.length >= 2)));
      if (hard) { phrases.push(cur); cur = []; }
    });
    if (cur.length) phrases.push(cur);

    const chunks = [];
    for (const ph of phrases) {
      let parts = null;
      const k0 = Math.max(1, Math.ceil(ph.length / o.maxWords), Math.ceil(charLen(words, ph) / cap));
      for (let k = k0; k <= ph.length && !parts; k++) { const r = bestPartition(words, ph, k, o.maxWords, cap); if (r) parts = r.parts; }
      if (!parts) parts = ph.map(i => [i]); // a single word longer than the cap: show it alone
      for (const p of parts) chunks.push({ words: p, lines: splitLines(words, p, o.maxCharsPerLine, o.maxLines), start: words[p[0]].start, end: words[p[p.length - 1]].end });
    }
    return chunks;
  }

  // Normalise chunks loaded from a spec (accepts [{words:[idx],lines:[[idx]]}] as written by to-words.mjs).
  function hydrateChunks(words, chunks, opts) {
    return chunks.map(c => {
      const idx = c.words || (c.lines || []).flat();
      const lines = c.lines || splitLines(words, idx, opts.maxCharsPerLine, opts.maxLines);
      return { words: idx, lines, start: words[idx[0]].start, end: words[idx[idx.length - 1]].end };
    });
  }

  const api = { CHUNK_DEFAULTS, chunkDefaults, normalizeWords, chunkWords, splitLines, hydrateChunks };

  // ---------------------------------------------------------------- browser-only helpers
  if (typeof document !== 'undefined') {
    // Build the caption DOM. cfg: { template, defaults, fontSize, makeWord(el, w, i) }
    api.setup = function (cfg) {
      const spec = mg.spec();
      const W = spec.width || 1080, H = spec.height || 1920;
      const vertical = H > W;
      const unit = Math.min(W, H) / 1080;
      const d = Object.assign({}, cfg.defaults, vertical ? cfg.defaults.v : cfg.defaults.h);
      const opt = k => (spec[k] !== undefined ? spec[k] : d[k]);
      const words = normalizeWords(Array.isArray(spec) ? spec : Array.isArray(spec.words) ? spec.words : (spec.words && spec.words.words) || []);
      const chunkOpts = Object.assign(chunkDefaults(cfg.template, W, H), spec.chunking || {});
      ['maxWords', 'maxCharsPerLine', 'maxLines', 'pause'].forEach(k => { if (spec[k] !== undefined) chunkOpts[k] = spec[k]; });
      const chunks = spec.chunks && spec.chunks.length && !spec.rechunk ? hydrateChunks(words, spec.chunks, chunkOpts) : chunkWords(words, chunkOpts);

      const fontSize = (spec.fontSize || d.fontSize) * (spec.fontSize ? 1 : unit);
      const y = spec.y !== undefined ? spec.y : ({ top: 0.18, center: 0.5, middle: 0.5, bottom: vertical ? 0.74 : 0.84 })[spec.position] ?? d.y;
      const maxWidth = (spec.maxWidth || d.maxWidth || 0.86) * W;

      const stage = document.createElement('div');
      stage.id = 'stage';
      Object.assign(stage.style, { position: 'absolute', left: 0, top: 0, width: W + 'px', height: H + 'px', overflow: 'hidden' });
      document.body.appendChild(stage);

      chunks.forEach((c, ci) => {
        const wrap = document.createElement('div');
        wrap.className = 'chunk';
        Object.assign(wrap.style, { position: 'absolute', left: '50%', top: (y * H) + 'px', fontSize: fontSize + 'px', width: 'max-content' });
        const inner = document.createElement('div');
        inner.className = 'inner';
        inner.style.position = 'relative';
        c.lines.forEach(line => {
          const l = document.createElement('div');
          l.className = 'line';
          line.forEach(wi => {
            const el = document.createElement('span');
            el.className = 'w';
            el.style.display = 'inline-block';
            cfg.makeWord(el, words[wi], wi);
            l.appendChild(el);
            c.els = c.els || {};
            c.els[wi] = el;
          });
          inner.appendChild(l);
        });
        wrap.appendChild(inner);
        stage.appendChild(wrap);
        c.wrap = wrap; c.inner = inner; c.index = ci;
      });

      const tail = spec.tail !== undefined ? spec.tail : 0.8;
      const last = words.length ? words[words.length - 1].end : 1;
      const duration = spec.duration || last + tail;

      // timing: show from first word (minus lead) until the next chunk appears or the last word + linger
      const lead = d.lead ?? 0.06, linger = spec.linger ?? d.linger ?? 0.45;
      chunks.forEach((c, i) => {
        c.show = Math.max(0, c.start - lead);
        const next = chunks[i + 1];
        const nextShow = next ? Math.max(0, next.start - lead) : Infinity;
        c.hide = Math.min(nextShow, c.end + linger, duration);
        if (c.hide <= c.show) c.hide = c.show + 0.1;
        c.gapAfter = nextShow - c.hide; // > 0 means the screen goes empty before the next chunk
      });

      // word "active" windows: from start to next word start (bridging short gaps)
      words.forEach((w, i) => {
        const n = words[i + 1];
        w.activeEnd = n && n.start - w.end < 0.35 ? n.start : w.end + 0.12;
      });

      return { spec, W, H, vertical, unit, opt, words, chunks, stage, fontSize, maxWidth, duration };
    };

    // Shrink any chunk wider than maxWidth and cache word boxes (relative to .inner).
    api.fit = function (ctx) {
      ctx.chunks.forEach(c => {
        c.wrap.style.display = 'block';
        const w = c.inner.offsetWidth;
        c.fit = w > ctx.maxWidth ? ctx.maxWidth / w : 1;
        c.boxes = {};
        for (const [wi, el] of Object.entries(c.els)) {
          c.boxes[wi] = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
        }
        c.size = { w: c.inner.offsetWidth, h: c.inner.offsetHeight };
        c.wrap.style.display = 'none';
      });
    };

    // chunk animation state at time t
    api.chunkState = function (c, t, inDur, outDur) {
      if (t < c.show || t >= c.hide) return { visible: false };
      const inP = mg.clamp((t - c.show) / inDur);
      // if the next chunk follows immediately, exit is a quick cut; otherwise full exit
      const od = c.gapAfter > 0.01 ? outDur : Math.min(outDur, 0.08);
      const outP = mg.clamp((t - (c.hide - od)) / od);
      return { visible: true, inP, outP, since: t - c.show };
    };

    api.wordState = function (w, t) {
      return {
        future: t < w.start,
        active: t >= w.start && t < w.activeEnd,
        past: t >= w.activeEnd,
        p: mg.clamp((t - w.start) / Math.max(0.05, w.end - w.start)),
        since: t - w.start,
        after: t - w.activeEnd,
      };
    };

    // index of the word active at t (or -1)
    api.activeWord = function (c, words, t) {
      for (const wi of c.words) { const w = words[wi]; if (t >= w.start && t < w.activeEnd) return wi; }
      return -1;
    };

    api.loadFonts = async function (family) {
      const fam = (mg.spec().font || family || '').split(',')[0].replace(/["']/g, '').trim();
      const sys = ['Inter', 'SF Pro Display', '-apple-system', 'Helvetica Neue', 'Arial', 'system-ui', 'sans-serif'];
      if (fam && !sys.includes(fam) || fam === 'Inter') await mg.loadFont(fam);
      // web fonts load lazily per weight: force the weights we use before anything is measured
      if (fam) await Promise.all([400, 500, 600, 700, 800, 900].map(w => document.fonts.load(`${w} 64px "${fam}"`).catch(() => {})));
      await document.fonts.ready;
    };
  }

  root.CaptionCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
