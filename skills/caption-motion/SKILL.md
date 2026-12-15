---
name: caption-motion
description: Make short-form style animated captions (word-by-word, active word highlighted, TikTok / Reels / Shorts / Hormozi / Submagic style) from word timestamps, an SRT/VTT file or Whisper JSON, and render them as a transparent overlay (.mov with alpha) or burned straight onto a video. Use whenever someone says "caption this video", "add animated subtitles", "word-by-word captions", "karaoke captions", "highlight the word being spoken", "burn in subtitles", "make captions like TikTok/Reels/Shorts", "turn this SRT into animated captions", "style my Whisper transcript", or hands over a transcript with timings and wants on-screen text. Templates - pop, karaoke, boxed, minimal. Vertical 1080x1920 and 16:9.
---

# Caption Motion

Animated captions driven by word timings. Each word knows when it is spoken; the template groups words
into on-screen chunks and animates the active word (pop / colour fill / sliding box / soft fade).

## When to use
- A video (or voiceover) needs captions that move with the speech: short-form (pop, boxed, karaoke) or long-form subtitles (minimal).
- The user has an SRT/VTT, a Whisper / whisperX JSON, or a list of `{word,start,end}`.
- No transcript yet? Transcribe first (e.g. `whisper talk.mp4 --word_timestamps True --output_format json`), then use this skill.

## One-time setup
```bash
cd <folder containing this SKILL.md>   # e.g. ~/.claude/skills/caption-motion
npm install                            # playwright; chromium: npx playwright install chromium (if missing)
```
Needs `ffmpeg` / `ffprobe` on PATH. Run all commands below from this folder.

## Step 1 - convert the transcript into a spec
```bash
node scripts/to-words.mjs talk.srt          --template pop     --vertical  --out out/talk.json
node scripts/to-words.mjs talk.whisper.json --template minimal --landscape --out out/talk.json
node scripts/to-words.mjs words.json        --template boxed   --width 1080 --height 1350 --out out/talk.json
```
- Input: `.srt`/`.vtt` (each cue's words get timings spread by word length inside the cue), Whisper JSON
  (`segments[].words`, top-level `words`, or segment text only), or a plain `[{word,start,end}]` array.
- Chunking: breaks on sentence ends, commas, pauses > `--pause` (0.45s) and SRT cue ends; long phrases are
  split into balanced chunks (never ending a chunk on "the / a / to ..."), and into 1-2 balanced lines.
- Flags: `--max-words N --max-chars N` (per line) `--max-lines N --pause S --offset S` (shift all timings),
  `--merge base.json` (keep styling fields from an existing spec). It prints every chunk - read them and
  re-run with different limits if a break looks wrong.

## Spec (JSON)
```json
{
  "template": "pop",
  "width": 1080, "height": 1920, "fps": 30,
  "words":  [ {"word":"Here's","start":0.15,"end":0.41}, {"word":"the","start":0.43,"end":0.64} ],
  "chunks": [ {"words":[0,1,2], "lines":[[0],[1,2]]} ],
  "theme":  { "accent": "#FFE14D", "text": "#ffffff", "stroke": "#000000" },
  "colors": ["#FFE14D", "#4DFF91"],
  "font": "Montserrat",
  "fontSize": 104,
  "position": "bottom",
  "y": 0.64,
  "maxWidth": 0.86,
  "uppercase": true,
  "tail": 0.8,
  "linger": 0.45
}
```
| field | default | meaning |
|---|---|---|
| `words` | required | `[{word,start,end}]`, seconds |
| `chunks` | auto | on-screen groups (word indices + lines). Written by to-words.mjs; omit to auto-chunk in the template, or set `"rechunk": true` |
| `maxWords`, `maxCharsPerLine`, `maxLines`, `pause` | per template | chunking limits when auto-chunking |
| `width`/`height` | 1080x1920 | any size; layout scales with min(width,height)/1080 |
| `template` | `pop` | informational for burn.mjs (`--template` / `--page` picks the HTML) |
| `theme.accent` | per template | highlight colour (pop word colour, karaoke fill, boxed box) |
| `theme.text`, `theme.stroke` | white / black | base text + outline. minimal: `theme.backdrop`, `theme.dim` |
| `colors` | - | list of accents cycled per chunk (pop, karaoke, boxed) |
| `font` | Montserrat (pop, boxed) / Inter | Google font name or CSS family |
| `fontSize` | pop 104, karaoke 86, boxed 92, minimal 56 (px @1080) | absolute px when set |
| `position` / `y` | per template | `top`/`center`/`bottom`, or `y` = vertical centre as a fraction of height |
| `maxWidth` | 0.8-0.88 | chunks wider than this fraction of the frame are scaled down |
| `uppercase` | pop/boxed true | set false for sentence case (karaoke/minimal: true to force caps) |
| `reveal` | `chunk` | pop only: `"word"` = each word pops on as it is spoken |
| `backdrop` | false | minimal only: dark rounded panel behind the text |
| `progressive` | true | minimal only: upcoming words slightly dimmed |
| `tail` | 0.8 | seconds after the last word; duration = last word end + tail (or set `duration`) |
| `linger` | ~0.45 | how long a chunk stays after its last word when there is a pause |
| `background` / `backgroundImage` | dark gradient | preview background (CSS / image path relative to the spec). Ignored with `--alpha` |

## Templates
| template | look | best for |
|---|---|---|
| `pop` | huge heavy uppercase, thick black outline, active word springs up + turns accent colour | Shorts/Reels/TikTok, hooks |
| `karaoke` | bold sentence case, colour sweeps left-to-right through each word as it is said | music, punchy VO, lyric-style |
| `boxed` | uppercase, rounded colour box glides from word to word behind the active word | talking heads, podcasts clips |
| `minimal` | clean sentence-case subtitles, soft fade, optional backdrop | long-form YouTube, interviews, tutorials |

Pick by platform: vertical short-form -> `pop` or `boxed`; music / rhythm -> `karaoke`; 16:9 long-form -> `minimal`.

## Render
```bash
# preview one frame (pick a time where a word is active) and LOOK at it with the Read tool
node scripts/render.mjs --page templates/pop.html --spec out/talk.json --still 2.4 --out out/check.png
# transparent overlay for editing (ProRes 4444 with alpha)
node scripts/render.mjs --page templates/pop.html --spec out/talk.json --alpha --out out/captions.mov
# flat mp4 / gif / webm preview
node scripts/render.mjs --page templates/pop.html --spec out/talk.json --out out/captions.mp4
node scripts/render.mjs --page templates/pop.html --spec out/talk.json --width 540 --height 960 --fps 15 --out out/captions.gif
# burn straight onto the source video (renders the alpha overlay at the video's size, then composites, keeps audio)
node scripts/burn.mjs --video talk.mp4 --spec out/talk.json --template pop --out out/talk-captioned.mp4 [--offset 0.0] [--keep]
```
Manual composite of an existing overlay:
`ffmpeg -i talk.mp4 -i captions.mov -filter_complex "[0:v][1:v]overlay=0:0:eof_action=pass,format=yuv420p" -map 0:a? -c:a copy out.mp4`

## Workflow
1. Get word timings (to-words.mjs). Read its chunk printout; re-run with other `--max-words/--max-chars` if needed.
2. Match `width/height` to the target video (burn.mjs does this automatically).
3. Render 2-3 stills at times where words are active (e.g. the middle of a long word, a two-line chunk) and Read them.
   Check: nothing clipped at the frame edges, active word readable, lines balanced, colours suit the footage.
4. Fix (fontSize, y, maxWidth, colors, chunk limits) and re-check.
5. Render the `.mov` (overlay) or run `burn.mjs` (finished video).

## Editor tips
- Premiere / Resolve / Final Cut: put the `.mov` on the track above the footage at the same start time - the alpha just works.
  Renders at the sequence size keep it pixel-sharp (use `--width/--height` or let burn.mjs probe it).
- Captions start at t=0 of the transcript. If the clip is trimmed, use `--offset` (to-words or burn) or slide the overlay.
- Keep captions out of the platform UI zone: on vertical video `y` between 0.55 and 0.72 is safe.
