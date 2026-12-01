// Star Catcher — game core.
// Pure logic only: no DOM, no canvas, no clock. The browser shell (index.html)
// and the video renderer (render/render-frames.mjs) both drive this same core,
// so the game in the video is the game you can play.
//
// Rules: stars fall from the top of a 540x960 field. Move the basket to catch
// them: a normal star scores 1, a golden star scores 5. A star that reaches
// the ground costs one of 3 lives and breaks the combo. Stars fall faster and
// spawn more often the longer the run lasts. Lose all 3 lives and the run ends.

export const FIELD_W = 540;
export const FIELD_H = 960;
export const BASKET_W = 104;
export const BASKET_H = 30;
export const BASKET_Y = 836; // top edge of the basket
export const BASKET_MAX_SPEED = 560; // px per second
export const STAR_R = 13;
export const GOLD_R = 16;
export const GOLD_CHANCE = 0.09;

// mulberry32: small deterministic RNG so a run can be replayed exactly.
export function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createGame(seed) {
  const state = {
    rng: makeRng(seed),
    t: 0,
    score: 0,
    lives: 3,
    combo: 0,
    bestCombo: 0,
    caught: 0,
    missed: 0,
    over: false,
    basketX: FIELD_W / 2, // centre of the basket
    basketVX: 0,
    stars: [], // {x, y, vy, gold, spin, id}
    spawnIn: 0.5,
    nextId: 1,
    events: [], // {type: 'catch'|'gold'|'miss'|'over', t, x, y, combo}
  };
  // Open with three stars already falling so the first catch comes quickly.
  for (const y of [140, 330, 520]) {
    spawnStar(state);
    state.stars[state.stars.length - 1].y = y;
  }
  return state;
}

function fallSpeed(state) {
  return Math.min(150 + state.t * 5.5, 360);
}

function spawnInterval(state) {
  return Math.max(0.85 - state.t * 0.008, 0.55);
}

function spawnStar(state) {
  const gold = state.rng() < GOLD_CHANCE;
  state.stars.push({
    id: state.nextId++,
    x: 34 + state.rng() * (FIELD_W - 68),
    y: -24,
    vy: fallSpeed(state) * (0.9 + state.rng() * 0.25),
    gold,
    spin: state.rng() * Math.PI * 2,
    spinV: (state.rng() - 0.5) * 1.6,
  });
}

// Advance the game by dt seconds. targetX is where the player wants the
// basket centre to go; the basket moves toward it at BASKET_MAX_SPEED.
export function step(state, dt, targetX) {
  if (state.over) return state;
  state.t += dt;

  // Basket movement: chase the target, capped speed, clamped to the field.
  const half = BASKET_W / 2;
  const want = Math.max(half, Math.min(FIELD_W - half, targetX));
  const dx = want - state.basketX;
  const maxMove = BASKET_MAX_SPEED * dt;
  const move = Math.max(-maxMove, Math.min(maxMove, dx));
  state.basketX += move;
  state.basketVX = dt > 0 ? move / dt : 0;

  // Spawning.
  state.spawnIn -= dt;
  while (state.spawnIn <= 0) {
    spawnStar(state);
    state.spawnIn += spawnInterval(state);
  }

  // Stars fall, get caught, or hit the ground.
  const survivors = [];
  for (const s of state.stars) {
    s.y += s.vy * dt;
    s.spin += s.spinV * dt;
    const r = s.gold ? GOLD_R : STAR_R;
    const overBasket =
      Math.abs(s.x - state.basketX) <= half + r * 0.4 &&
      s.y + r >= BASKET_Y &&
      s.y - r <= BASKET_Y + BASKET_H;
    if (overBasket) {
      state.combo += 1;
      state.bestCombo = Math.max(state.bestCombo, state.combo);
      state.caught += 1;
      state.score += s.gold ? 5 : 1;
      state.events.push({
        type: s.gold ? 'gold' : 'catch',
        t: state.t,
        x: s.x,
        y: BASKET_Y,
        combo: state.combo,
      });
    } else if (s.y - r > FIELD_H) {
      state.missed += 1;
      state.lives -= 1;
      state.combo = 0;
      state.events.push({ type: 'miss', t: state.t, x: s.x, y: FIELD_H - 8, combo: 0 });
      if (state.lives <= 0) {
        state.over = true;
        state.events.push({ type: 'over', t: state.t, x: state.basketX, y: BASKET_Y, combo: 0 });
      }
    } else {
      survivors.push(s);
    }
  }
  state.stars = survivors;
  return state;
}
