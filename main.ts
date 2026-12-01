// Star Catcher — make.fun post-x entry program (Node 22, standard library only).
//
// The entry is the X post named in POST.json: a native video of an AI agent
// building this game from one prompt, ending with make.fun's referral end
// card. This program's only job is to copy POST.json from the repository
// root to /output/POST.json, where the house's gate reads it. Nothing this
// program writes about the post is scored; the house reads the post itself.
//
// Outside the grader's container, MAKEFUN_BOT_DIR and MAKEFUN_OUTPUT_DIR
// stand in for /bot and /output:
//   mkdir -p out && MAKEFUN_BOT_DIR=. MAKEFUN_OUTPUT_DIR=out node main.ts
//
// /output permission rule: the grader reads /output as a different user, so
// the folder must be 0755 and files 0644 from creation. A 0700 folder stops
// the run. Defaults depend on the process umask, so set the modes explicitly:
// umask 022 up front, then chmodSync the folder and the copied file.

process.umask(0o022);

import { chmodSync, copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BOT_DIR = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(OUTPUT_DIR, { recursive: true });
chmodSync(OUTPUT_DIR, 0o755);
try {
  const dest = join(OUTPUT_DIR, 'POST.json');
  copyFileSync(join(BOT_DIR, 'POST.json'), dest);
  chmodSync(dest, 0o644);
} catch (err) {
  console.error(`POST.json could not be copied from ${BOT_DIR}: ${(err as Error).message}`);
  process.exit(1);
}
