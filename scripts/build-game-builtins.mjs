// 把 public/game-builtins/*.html 寫成 lib/game-builtin-html.ts 的字串常數。
// 改內建遊戲：先改 HTML，再跑 node scripts/build-game-builtins.mjs。
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const html = file => JSON.stringify(readFileSync(new URL(`public/game-builtins/${file}`, root), "utf8"));

writeFileSync(new URL("lib/game-builtin-html.ts", root), `// Generated from project source HTML files for built-in game templates.
// Do not edit manually; update the source HTML and regenerate if needed.

export const DOUDIZHU_GAME_HTML = ${html("doudizhu.html")};

export const TRUTH_OR_DARE_GAME_HTML = ${html("truth-or-dare.html")};
`);
