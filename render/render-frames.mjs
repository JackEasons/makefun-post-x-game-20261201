// Star Catcher video renderer.
// Renders the whole clip frame by frame with a small software rasterizer at
// 540x960 (ffmpeg upscales to 1080x1920 afterwards). The gameplay segment
// runs the real game core (game/game-core.mjs) driven by a demo AI, and the
// terminal segment types out the real lines of that same file.
//
// Usage:
//   node render/render-frames.mjs --sim [seed]   simulate only, print events
//   node render/render-frames.mjs                render frames + events.json

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGame, step, makeRng, FIELD_W, FIELD_H, BASKET_W, BASKET_H, BASKET_Y, STAR_R, GOLD_R } from '../game/game-core.mjs';
import { drawText, drawTextCentered, textWidth, LINE_H } from './font.mjs';

const W = FIELD_W;
const H = FIELD_H;
const FPS = 30;
const DUR = 48.2;
const FRAMES = Math.round(DUR * FPS);

const T_HOOK_END = 3.6;
const T_TERM_END = 14.0;
const T_GAME_START = 14.6;
const T_CTA = 41.0;
const T_CARD = 43.2;

const SEED = Number(process.env.GAME_SEED || 13);

// ---------- demo AI ----------
// Predictive: every frame it works out when each star reaches basket level
// and heads for the earliest arrival, with a small deterministic aim wobble.
// It "blinks" once around t=20s (heads for the second-earliest star for
// 0.8s) so the run has one honest miss and a recovery.
function makeDemoAI() {
  let target = W / 2;
  return function demoTarget(state) {
    if (state.stars.length > 0) {
      const byArrival = [...state.stars].sort(
        (a, b) => (BASKET_Y - a.y) / a.vy - (BASKET_Y - b.y) / b.vy,
      );
      const blink = state.t >= 20.0 && state.t < 20.8;
      const pick = blink && byArrival.length > 1 ? byArrival[1] : byArrival[0];
      const wobble = 9 * Math.sin(state.t * 1.7) + 5 * Math.sin(state.t * 4.3);
      target = pick.x + wobble;
    }
    return target;
  };
}

function simulate(seed, seconds) {
  const state = createGame(seed);
  const ai = makeDemoAI();
  const dt = 1 / FPS;
  for (let i = 0; i < seconds * FPS; i++) step(state, dt, ai(state));
  return state;
}

if (process.argv.includes('--sim')) {
  const seed = Number(process.argv[process.argv.indexOf('--sim') + 1] || SEED);
  const s = simulate(seed, DUR - T_GAME_START);
  console.log(`seed ${seed}: score=${s.score} caught=${s.caught} missed=${s.missed} lives=${s.lives} over=${s.over} bestCombo=${s.bestCombo}`);
  for (const e of s.events) console.log(`  ${e.type} at game-t ${e.t.toFixed(2)} (video ${(e.t + T_GAME_START).toFixed(2)}) combo=${e.combo}`);
  process.exit(0);
}

// ---------- frame buffer ----------
const buf = new Uint8Array(W * H * 3);
let shakeX = 0;
let shakeY = 0;

function setPx(x, y, c) {
  x = (x | 0) + shakeX;
  y = (y | 0) + shakeY;
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const i = (y * W + x) * 3;
  buf[i] = c[0];
  buf[i + 1] = c[1];
  buf[i + 2] = c[2];
}

function blendPx(x, y, c, a) {
  x = (x | 0) + shakeX;
  y = (y | 0) + shakeY;
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const i = (y * W + x) * 3;
  buf[i] = Math.round(buf[i] * (1 - a) + c[0] * a);
  buf[i + 1] = Math.round(buf[i + 1] * (1 - a) + c[1] * a);
  buf[i + 2] = Math.round(buf[i + 2] * (1 - a) + c[2] * a);
}

function fillRect(x, y, w, h, c) {
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) setPx(xx, yy, c);
}

function blendRect(x, y, w, h, c, a) {
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) blendPx(xx, yy, c, a);
}

function fillCircle(cx, cy, r, c) {
  for (let yy = Math.floor(cy - r); yy <= cy + r; yy++) {
    const dy = yy - cy;
    const dx = Math.sqrt(Math.max(0, r * r - dy * dy));
    for (let xx = Math.floor(cx - dx); xx <= cx + dx; xx++) setPx(xx, yy, c);
  }
}

function fillRoundRect(x, y, w, h, r, c) {
  for (let yy = y; yy < y + h; yy++) {
    let inset = 0;
    const topD = yy - y;
    const botD = y + h - 1 - yy;
    const d = Math.min(topD, botD);
    if (d < r) inset = Math.round(r - Math.sqrt(Math.max(0, r * r - (r - d) * (r - d))));
    for (let xx = x + inset; xx < x + w - inset; xx++) setPx(xx, yy, c);
  }
}

// Even-odd polygon fill (used for the 5-point stars).
function fillPoly(pts, c, alpha) {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minY = Math.min(minY, p[1]);
    maxY = Math.max(maxY, p[1]);
  }
  for (let yy = Math.floor(minY); yy <= maxY; yy++) {
    const xs = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      if (y1 === y2) continue;
      if (yy >= Math.min(y1, y2) && yy < Math.max(y1, y2)) {
        xs.push(x1 + ((yy - y1) / (y2 - y1)) * (x2 - x1));
      }
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      for (let xx = Math.ceil(xs[i]); xx <= xs[i + 1]; xx++) {
        if (alpha === undefined) setPx(xx, yy, c);
        else blendPx(xx, yy, c, alpha);
      }
    }
  }
}

function starPoints(cx, cy, R, rot) {
  const pts = [];
  const r = R * 0.46;
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? R : r;
    const a = rot + (i * Math.PI) / 5 - Math.PI / 2;
    pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
  }
  return pts;
}

// ---------- palette ----------
const C = {
  white: [245, 247, 255],
  dim: [170, 182, 210],
  magenta: [233, 63, 216],
  gold: [255, 210, 63],
  star: [255, 233, 168],
  amber: [232, 163, 61],
  amberDark: [166, 106, 32],
  amberLight: [255, 199, 102],
  red: [255, 84, 96],
  green: [92, 230, 150],
  termBg: [13, 17, 23],
  termEdge: [48, 58, 78],
  codePlain: [219, 228, 245],
  codeKey: [255, 126, 219],
  codeStr: [255, 210, 63],
  codeNum: [126, 224, 255],
  codeCom: [107, 122, 144],
};

// Sky gradient rows, precomputed once.
const skyRows = [];
for (let y = 0; y < H; y++) {
  const k = y / H;
  skyRows.push([
    Math.round(9 + 22 * k),
    Math.round(14 + 26 * k),
    Math.round(36 + 48 * k),
  ]);
}

// Fixed twinkle field.
const twinkles = [];
{
  const rng = makeRng(7);
  for (let i = 0; i < 130; i++) {
    twinkles.push({ x: rng() * W, y: rng() * H * 0.92, p: rng() * Math.PI * 2, s: rng() < 0.12 ? 2 : 1 });
  }
}

function drawSky(t, dim) {
  for (let y = 0; y < H; y++) {
    const c = skyRows[y];
    const cc = dim ? [Math.round(c[0] * 0.55), Math.round(c[1] * 0.55), Math.round(c[2] * 0.6)] : c;
    for (let x = 0; x < W; x++) setPx(x, y, cc);
  }
  for (const s of twinkles) {
    const b = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * 1.8 + s.p));
    const v = Math.round(210 * b * (dim ? 0.5 : 1));
    fillRect(Math.round(s.x), Math.round(s.y), s.s, s.s, [v, v, Math.min(255, v + 20)]);
  }
  // Moon, top right.
  fillCircle(468, 86, 30, dim ? [120, 126, 140] : [232, 236, 245]);
  fillCircle(458, 78, 26, dim ? [70, 76, 92] : [16, 24, 48]);
}

// Ambient falling stars for the hook scene.
const ambient = [];
{
  const rng = makeRng(23);
  for (let i = 0; i < 16; i++) {
    ambient.push({ x: 20 + rng() * (W - 40), y: rng() * H, vy: 60 + rng() * 90, rot: rng() * 6.28, gold: rng() < 0.15 });
  }
}

function drawAmbientStars(t) {
  for (const s of ambient) {
    const y = ((s.y + s.vy * t) % (H + 60)) - 30;
    const R = s.gold ? 11 : 9;
    fillPoly(starPoints(s.x, y, R * 1.9, s.rot + t * 0.4), s.gold ? C.gold : C.star, 0.16);
    fillPoly(starPoints(s.x, y, R, s.rot + t * 0.4), s.gold ? C.gold : C.star);
  }
}

function drawHeadline(str, y, scale, color, alpha) {
  const shadow = [8, 10, 24];
  drawTextCentered(setPx, str, W / 2 + 3, y + 3, scale, shadow);
  if (alpha >= 1) {
    drawTextCentered(setPx, str, W / 2, y, scale, color);
  } else {
    drawTextCentered((x, yy, c) => blendPx(x, yy, c, alpha), str, W / 2, y, scale, color);
  }
}

// ---------- hook scene ----------
const PROMPT_LINES = ['> Build me a tiny game:', '> catch the falling stars.'];

function drawHook(t) {
  drawSky(t, false);
  drawAmbientStars(t);
  const a1 = Math.min(1, Math.max(0, (t - 0.15) / 0.4));
  const a2 = Math.min(1, Math.max(0, (t - 0.55) / 0.4));
  if (a1 > 0) drawHeadline('I GAVE MY AI', 250, 6, C.white, a1);
  if (a2 > 0) drawHeadline('ONE PROMPT...', 330, 6, C.magenta, a2);

  // Prompt box with typewriter text.
  const bx = 44;
  const by = 470;
  const bw = W - 88;
  const bh = 150;
  if (t > 1.0) {
    fillRoundRect(bx, by, bw, bh, 14, C.termEdge);
    fillRoundRect(bx + 2, by + 2, bw - 4, bh - 4, 12, C.termBg);
    const totalChars = PROMPT_LINES.join('').length;
    const typed = Math.floor(Math.max(0, t - 1.15) * 16);
    let used = 0;
    PROMPT_LINES.forEach((line, li) => {
      const n = Math.max(0, Math.min(line.length, typed - used));
      used += line.length;
      if (n > 0) drawText(setPx, line.slice(0, n), bx + 24, by + 30 + li * 52, 3, C.codePlain);
    });
    // Blinking cursor after the typed text.
    if (typed < totalChars && Math.floor(t * 2.4) % 2 === 0) {
      const li = typed >= PROMPT_LINES[0].length ? 1 : 0;
      const col = li === 0 ? typed : typed - PROMPT_LINES[0].length;
      fillRect(bx + 24 + col * 18, by + 30 + li * 52, 14, 24, C.magenta);
    }
  }
  const a3 = Math.min(1, Math.max(0, (t - 2.9) / 0.4));
  if (a3 > 0) {
    drawTextCentered((x, y, c) => blendPx(x, y, c, a3), 'watch what happens', W / 2, 700, 3, C.dim);
  }
}

// ---------- terminal scene ----------
const here = dirname(fileURLToPath(import.meta.url));
const coreSource = readFileSync(join(here, '..', 'game', 'game-core.mjs'), 'utf8');
const CODE_LINES = coreSource
  .split('\n')
  .map((l) => l.replace(/\s+$/, ''))
  .filter((l) => l.trim().length > 0 && l.length <= 38)
  .slice(0, 44);

const KEYWORDS = new Set(['export', 'function', 'const', 'let', 'return', 'if', 'else', 'for', 'while', 'new', 'of', 'true', 'false', 'null']);

function drawCodeLine(line, x, y) {
  const scale = 2;
  const adv = 12;
  let cx = x;
  const commentAt = line.indexOf('//');
  const codePart = commentAt >= 0 ? line.slice(0, commentAt) : line;
  const commentPart = commentAt >= 0 ? line.slice(commentAt) : '';
  const tokens = codePart.split(/(\s+|'[^']*'|\b\d+(?:\.\d+)?\b|[A-Za-z_$][\w$]*)/g).filter((s) => s !== '');
  for (const tok of tokens) {
    let color = C.codePlain;
    if (/^\s+$/.test(tok)) color = C.codePlain;
    else if (tok.startsWith("'")) color = C.codeStr;
    else if (/^\d/.test(tok)) color = C.codeNum;
    else if (KEYWORDS.has(tok)) color = C.codeKey;
    drawText(setPx, tok, cx, y, scale, color);
    cx += tok.length * adv;
  }
  if (commentPart) drawText(setPx, commentPart, cx, y, scale, C.codeCom);
}

const TERM_STATUSES = [
  [3.6, 'reading the prompt...'],
  [5.2, 'writing game-core.mjs'],
  [7.6, 'adding star physics'],
  [9.8, 'wiring basket controls'],
  [11.6, 'playtesting demo AI'],
  [13.0, 'all checks green'],
];
const TERM_FILES = [
  [6.4, 'game-core.mjs'],
  [9.4, 'index.html'],
  [12.2, 'render-frames.mjs'],
];

function drawTerminal(t) {
  drawSky(t, true);
  // Panel slides up over 0.5s.
  const slide = Math.min(1, Math.max(0, (t - T_HOOK_END) / 0.5));
  const ease = 1 - (1 - slide) * (1 - slide);
  const px = 26;
  const pw = W - 52;
  const ph = 700;
  const py = Math.round(120 + (1 - ease) * 500);

  fillRoundRect(px, py, pw, ph, 16, C.termEdge);
  fillRoundRect(px + 2, py + 2, pw - 4, ph - 4, 14, C.termBg);
  // Header: dots + title.
  fillCircle(px + 26, py + 24, 7, C.red);
  fillCircle(px + 50, py + 24, 7, C.gold);
  fillCircle(px + 74, py + 24, 7, C.green);
  drawText(setPx, 'agent - star-catcher', px + 96, py + 16, 2, C.dim);
  fillRect(px + 2, py + 44, pw - 4, 2, C.termEdge);

  // Code: lines type in bursts, then scroll.
  const codeTop = py + 58;
  const lineH = LINE_H * 2; // 18
  const visibleRows = 24;
  const codeElapsed = Math.max(0, t - (T_HOOK_END + 0.3));
  const linesShown = Math.min(CODE_LINES.length, Math.floor(codeElapsed * 4.6));
  const firstRow = Math.max(0, linesShown - visibleRows);
  for (let i = firstRow; i < linesShown; i++) {
    const row = i - firstRow;
    const isLast = i === linesShown - 1;
    const line = CODE_LINES[i];
    const frac = isLast ? Math.min(1, (codeElapsed * 4.6 - i) * 3) : 1;
    const n = Math.max(1, Math.floor(line.length * frac));
    drawCodeLine(line.slice(0, n), px + 20, codeTop + row * lineH);
  }
  // Cursor at the typing point.
  if (linesShown < CODE_LINES.length && Math.floor(t * 2.4) % 2 === 0) {
    const row = linesShown - firstRow;
    fillRect(px + 20, codeTop + row * lineH, 10, 16, C.magenta);
  }

  // File ticks.
  TERM_FILES.forEach(([ft, name], i) => {
    if (t >= ft) {
      const fy = py + ph - 150 + i * 34;
      drawText(setPx, '✓', px + 20, fy, 2, C.green);
      drawText(setPx, name, px + 44, fy, 2, C.codePlain);
    }
  });

  // Status + progress bar.
  let status = TERM_STATUSES[0][1];
  for (const [st, s] of TERM_STATUSES) if (t >= st) status = s;
  const spin = '|/-\\'[Math.floor(t * 8) % 4];
  drawText(setPx, `▸ ${status} ${spin}`, px + 20, py + ph - 44, 2, C.dim);
  const prog = Math.min(1, Math.max(0, (t - T_HOOK_END) / 9.4));
  fillRect(px + 20, py + ph - 20, pw - 40, 6, C.termEdge);
  fillRect(px + 20, py + ph - 20, Math.round((pw - 40) * prog), 6, C.magenta);

  // RUNNING stamp near the end of the scene.
  if (t >= 13.3) {
    const a = Math.min(1, (t - 13.3) / 0.25);
    blendRect(0, 0, W, H, [4, 6, 14], 0.72 * a);
    fillRoundRect(52, 396, W - 104, 168, 14, [6, 10, 22]);
    fillRoundRect(52, 396, W - 104, 4, 2, C.green);
    drawHeadline('▶ RUNNING', 424, 6, C.green, a);
    drawTextCentered((x, y, c) => blendPx(x, y, c, a), 'STAR CATCHER', W / 2, 496, 4, C.white);
  }
}

// ---------- gameplay scene ----------
function drawBasket(state) {
  const cx = state.basketX;
  const topW = BASKET_W;
  const botW = 74;
  const y = BASKET_Y;
  const tilt = Math.max(-6, Math.min(6, state.basketVX * 0.012));
  // Ground shadow.
  blendRect(Math.round(cx - topW / 2), 938, topW, 5, [0, 0, 0], 0.35);
  // Body: trapezoid with weave bands.
  for (let row = 0; row < BASKET_H; row++) {
    const k = row / BASKET_H;
    const w = Math.round(topW + (botW - topW) * k);
    const band = Math.floor(row / 6) % 2 === 0;
    const c = band ? C.amber : C.amberDark;
    const x0 = Math.round(cx - w / 2 + tilt * (1 - k));
    fillRect(x0, y + row, w, 1, c);
    // Vertical weave ticks.
    for (let vx = x0 + 8; vx < x0 + w - 4; vx += 14) {
      if ((Math.floor(row / 6) + Math.floor(vx / 14)) % 2 === 0) setPx(vx, y + row, C.amberDark);
    }
  }
  // Rim.
  fillRect(Math.round(cx - topW / 2 - 4 + tilt), y - 6, topW + 8, 8, C.amberLight);
  fillRect(Math.round(cx - topW / 2 - 4 + tilt), y + 2, topW + 8, 2, C.amberDark);
}

function drawGame(state, t, fx) {
  drawSky(t, false);
  // Horizon glow.
  blendRect(0, 930, W, 30, [40, 30, 70], 0.5);
  fillRect(0, 940, W, 2, [90, 80, 140]);

  // Stars.
  for (const s of state.stars) {
    const R = s.gold ? GOLD_R : STAR_R;
    const c = s.gold ? C.gold : C.star;
    fillPoly(starPoints(s.x, s.y, R * 2.0, s.spin), c, 0.14);
    fillPoly(starPoints(s.x, s.y, R, s.spin), c);
    fillCircle(s.x, s.y, 2.5, [255, 255, 255]);
  }

  drawBasket(state);

  // Particles.
  for (const p of fx.particles) {
    const a = Math.max(0, 1 - p.age / p.life);
    blendRect(Math.round(p.x), Math.round(p.y), 3, 3, p.color, a);
  }
  // Popups.
  for (const p of fx.popups) {
    const a = Math.max(0, 1 - p.age / 0.85);
    const y = p.y - p.age * 46;
    drawTextCentered((x, yy, c) => blendPx(x, yy, c, a), p.text, p.x, Math.round(y), p.scale, p.color);
  }

  // HUD.
  drawText(setPx, `SCORE ${String(state.score).padStart(4, '0')}`, 18, 16, 3, C.white);
  for (let i = 0; i < 3; i++) {
    drawText(setPx, '♥', W - 40 - i * 26, 16, 3, i < state.lives ? C.red : [70, 76, 96]);
  }
  if (state.combo >= 5) {
    const pulse = 1 + 0.12 * Math.sin(t * 10);
    drawTextCentered(setPx, `COMBO x${state.combo}`, W / 2, 64, Math.round(3 * pulse), C.magenta);
  }

  // Miss flash.
  if (fx.missFlash > 0) {
    blendRect(0, 0, W, H, C.red, 0.16 * fx.missFlash);
  }

  // CTA band.
  if (t >= T_CTA) {
    const slide = Math.min(1, (t - T_CTA) / 0.4);
    const by = Math.round(880 - slide * 120);
    blendRect(0, by, W, 120, [6, 8, 18], 0.93);
    fillRect(0, by, W, 3, C.magenta);
    drawTextCentered(setPx, 'ONE PROMPT. ONE GAME.', W / 2, by + 26, 4, C.white);
    drawTextCentered(setPx, 'BUILD YOURS ON MAKE.FUN', W / 2, by + 72, 3, C.magenta);
  }
}

// ---------- main render ----------
const framesDir = join(here, '..', 'work', 'frames');
mkdirSync(framesDir, { recursive: true });

const game = createGame(SEED);
const ai = makeDemoAI();
const fx = { particles: [], popups: [], missFlash: 0 };
const rngFx = makeRng(99);
const audioEvents = { catches: [], misses: [], lineTimes: [], running: T_GAME_START, cta: T_CTA, card: T_CARD, dur: DUR };
for (let i = 0; i < CODE_LINES.length; i++) audioEvents.lineTimes.push(T_HOOK_END + 0.3 + i / 4.6);

let seenEvents = 0;
const header = Buffer.from(`P6\n${W} ${H}\n255\n`);

for (let f = 0; f < FRAMES; f++) {
  const t = f / FPS;
  shakeX = 0;
  shakeY = 0;

  if (t < T_HOOK_END) {
    drawHook(t);
  } else if (t < T_GAME_START) {
    drawTerminal(t);
  } else {
    // Advance the game one frame (the sim was verified with --sim).
    step(game, 1 / FPS, ai(game));
    // Turn new game events into effects + audio cues.
    while (seenEvents < game.events.length) {
      const e = game.events[seenEvents++];
      const vt = T_GAME_START + e.t;
      if (e.type === 'catch' || e.type === 'gold') {
        audioEvents.catches.push({ t: vt, combo: e.combo, gold: e.type === 'gold' });
        for (let i = 0; i < (e.type === 'gold' ? 22 : 12); i++) {
          const a = rngFx() * Math.PI * 2;
          const sp = 40 + rngFx() * 150;
          fx.particles.push({
            x: e.x, y: e.y - 6,
            vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60,
            age: 0, life: 0.45 + rngFx() * 0.3,
            color: e.type === 'gold' ? C.gold : C.star,
          });
        }
        fx.popups.push({ text: e.type === 'gold' ? '+5' : '+1', x: e.x, y: e.y - 44, age: 0, scale: e.type === 'gold' ? 4 : 3, color: e.type === 'gold' ? C.gold : C.white });
      } else if (e.type === 'miss') {
        audioEvents.misses.push(vt);
        fx.missFlash = 1;
        fx.popups.push({ text: 'MISS', x: Math.max(70, Math.min(W - 70, e.x)), y: H - 150, age: 0, scale: 4, color: C.red });
      }
    }
    // Age effects.
    for (const p of fx.particles) {
      p.age += 1 / FPS;
      p.x += p.vx / FPS;
      p.y += p.vy / FPS;
      p.vy += 320 / FPS;
    }
    fx.particles = fx.particles.filter((p) => p.age < p.life);
    for (const p of fx.popups) p.age += 1 / FPS;
    fx.popups = fx.popups.filter((p) => p.age < 0.85);
    if (fx.missFlash > 0) {
      fx.missFlash = Math.max(0, fx.missFlash - 3.2 / FPS);
      shakeX = Math.round((rngFx() - 0.5) * 6 * fx.missFlash);
      shakeY = Math.round((rngFx() - 0.5) * 4 * fx.missFlash);
    }
    drawGame(game, t, fx);
    // Fade in from the terminal scene.
    if (t < T_GAME_START + 0.4) {
      blendRect(0, 0, W, H, [4, 6, 14], 0.55 * (1 - (t - T_GAME_START) / 0.4));
    }
  }

  writeFileSync(join(framesDir, `f${String(f).padStart(5, '0')}.ppm`), Buffer.concat([header, Buffer.from(buf)]));
  if (f % 300 === 0) console.log(`frame ${f}/${FRAMES}`);
}

writeFileSync(join(here, '..', 'work', 'events.json'), JSON.stringify(audioEvents, null, 1));
console.log(`done: ${FRAMES} frames, score=${game.score} caught=${game.caught} missed=${game.missed} lives=${game.lives} over=${game.over}`);
