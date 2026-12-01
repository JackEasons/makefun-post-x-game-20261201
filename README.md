# Star Catcher — an AI agent builds a game from one prompt

![make.fun bounty](https://img.shields.io/badge/make.fun-bounty-e93fd8)
![license](https://img.shields.io/badge/license-MIT-blue)
![node](https://img.shields.io/badge/node-22%2B-green)
![video](https://img.shields.io/badge/video-1080x1920%20MP4-orange)

![Star Catcher gameplay](video/poster.png)

**Star Catcher** is a tiny browser game built by an AI coding agent from a single
prompt — *"Build me a tiny game: catch the falling stars"* — as an entry to the
make.fun bounty
[The agent builds a game from one prompt](https://make.fun/bounty/post-x-the-agent-builds-a-game-from-20261201-0800).
The entry video ([`video/star-catcher.mp4`](video/star-catcher.mp4), 48 s, 9:16)
shows the prompt, the agent writing the code, and the finished game being
played, and ends with make.fun's referral end card.

## The game

Stars fall from a night sky. Move the basket to catch them: a normal star
scores 1, a golden star scores 5. A star that reaches the ground costs one of
3 lives and breaks your combo. Stars fall faster and spawn more often the
longer the run lasts.

Play it by serving the `game/` folder and opening `index.html`:

```sh
cd game && python3 -m http.server 8000
# open http://localhost:8000
```

Move with the mouse, touch, or the ← → arrow keys.

## How it is put together

- `game/game-core.mjs` — the whole game logic as a pure, deterministic core
  (seeded RNG, no DOM, no clock). The browser shell and the video renderer
  both drive this same core, so the game in the video is the game you play.
- `game/index.html` — the browser shell: canvas rendering, input, HUD.
- `render/font.mjs` — a tiny 5×7 bitmap font for the video renderer.
- `render/render-frames.mjs` — renders the video frame by frame with a small
  software rasterizer at 540×960. The terminal segment types out the real
  lines of `game-core.mjs`; the gameplay segment runs the real game core
  driven by a predictive demo AI (seed 13: 68 points, one honest miss).
  `node render/render-frames.mjs --sim 13` prints the run's event log.
- `render/synth-audio.mjs` — synthesizes the soundtrack (chiptune loop,
  typing ticks, catch blips pitched by combo) from the render's event log.
- `main.ts` — the make.fun entry program: copies `POST.json` to `/output`
  with explicit 0755/0644 permissions (the grader reads `/output` as another
  user; a 0700 folder would stop the run).
- `POST.json` — the address of the X post that carries the video.

## Rebuilding the video

```sh
node render/render-frames.mjs
node render/synth-audio.mjs
ffmpeg -framerate 30 -i work/frames/f%05d.ppm -i work/audio.wav \
  -vf "scale=1080:1920:flags=neighbor" -c:v libx264 -pix_fmt yuv420p \
  -crf 18 -r 30 -c:a aac -b:a 160k -shortest work/base.mp4
```

Then lay make.fun's 9:16 referral end card
(`makefun-card-9x16-transparent.webm` from
<https://make.fun/press/manifest.json>, used as-is) over the last seconds —
blur and desaturate the clip as it arrives — and type the referral code into
the card's field in JetBrains Mono Bold.

## License

MIT — see [LICENSE](LICENSE).
