#!/usr/bin/env node
/* eslint-disable */
// 全站字級檢查：新的字級只能用 styles/tokens.css 的 --type-*（或剛好等於其中一級的數字）。
//
//   node scripts/qa/type-scale.cjs            印出還沒改的總數和每種大小
//   node scripts/qa/type-scale.cjs --check    有允許清單以外的就以 1 結束
//   node scripts/qa/type-scale.cjs --shrink   改掉舊的之後把清單收小；只會變少，多出來的不會寫進去
//   node scripts/qa/type-scale.cjs --list     逐條列出（檔案:行 大小）
//
// 舊的值列在 scripts/qa/type-scale-allowlist.json：檔案 → 大小 → 幾處。
// 真的要用別的大小（藝術頁的大字、輸入框），在同一行寫「字級例外：原因」。

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const LIST_FILE = path.join(__dirname, "type-scale-allowlist.json");
const DIRS = ["app", "components", "lib", "styles"];
const MARK = "字級例外：";

/** 七級的大小直接從 tokens.css 讀，只有一份 */
function readScale() {
  const css = fs.readFileSync(path.join(ROOT, "styles", "tokens.css"), "utf8");
  return Object.fromEntries([...css.matchAll(/--type-([a-z]+):\s*([\d.]+)px/g)].map(m => [m[1], Number(m[2])]));
}

const RULES = [
  /(?<![\w-])font-size\s*:\s*([^;}"`\n]+)/g,                          // CSS
  /(?<![\w-])font\s*:\s*([^;}"`\n]*(?:\d(?:px|rem)|var\(--)[^;}"`\n]*)/g, // CSS 縮寫
  /fontSize\s*:\s*("[^"\n]*"|'[^'\n]*'|`[^`\n]*`|[^,}\n]+)/g,         // 行內樣式
  /text-\[((?:calc|clamp|min|max)?\(?[\d.][^\]\n]*(?:px|rem)[^\]\n]*)\]/g, // Tailwind 任意值
];
const NAMED = /(?<![\w-])(ts-\d+|text-(?:xs|sm|base|lg|[2-6]?xl))(?![\w-])/g;

/** 變數名 → 定義裡寫的大小（px、rem 或 --type-*）；顏色、字型這種沒有大小的不收 */
function readVars(texts) {
  const vars = {};
  // 共用小類別（.ts-12、.text-xs）照 base.css 給的大小算
  for (const text of texts) for (const [, name, value] of text.matchAll(/^\s*\.(ts-\d+|text-(?:xs|sm|base|lg|[2-6]?xl)) *\{ *font-size: *([^;]+);/gm)) (vars[name] ??= []).push(value);
  for (const text of texts) for (const [, name, value] of text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+)["']?\s*:\s*["'`]?((?:calc|clamp|max|min)?\(?\s*(?:[\d.]+(?:px|rem)|var\(--type-)[^;}"'`\n]*)/g)) (vars[name] ??= []).push(value);
  return vars;
}

/** 一個值裡不在級距內的大小；全部合格就是空的 */
function offScale(raw, sizes, vars, seen = []) {
  const on = n => Object.values(sizes).includes(n) || n === 0;
  const value = raw.replace(/var\(--app-text-scale[^)]*\)/g, "").replace(/\/\s*(?:calc\([^)]*\)|[\d.]+\w*)/g, "");
  const out = [];
  for (const [, name] of value.matchAll(/var\((--[\w-]+)/g)) {
    if (name.startsWith("--type-")) { if (!(name.slice(7) in sizes)) out.push(name); }
    else if (!seen.includes(name) && (vars[name] ?? []).some(v => offScale(v, sizes, vars, [...seen, name]).length)) out.push(name);
  }
  for (const [, n, unit] of value.matchAll(/(\d*\.?\d+)(px|rem)\b/g)) if (unit === "rem" ? Number(n) : !on(Number(n))) out.push(`${Number(n)}${unit}`);
  if (/^\d+(?:\.\d+)?$/.test(value.trim()) && !on(Number(value))) out.push(`${Number(value)}px`);
  return out;
}

/** 一個檔案裡每一處級距外的字級 */
function scanText(text, isCss, sizes = readScale(), vars = readVars([text])) {
  const lines = text.split("\n");
  const exempt = lines.map(line => line.includes(MARK));
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, c => c.replace(/[^\n]/g, " "));
  const found = [];
  const lineAt = index => clean.slice(0, index).split("\n").length;
  for (const rule of RULES) for (const m of clean.matchAll(rule)) {
    const bad = offScale(m[1], sizes, vars);
    if (bad.length) found.push({ line: lineAt(m.index), size: bad.join("+") });
  }
  if (!isCss) for (const m of clean.matchAll(NAMED)) if (!vars[m[1]] || vars[m[1]].some(v => offScale(v, sizes, vars).length)) found.push({ line: lineAt(m.index), size: m[1] });
  return found.filter(hit => !exempt[hit.line - 1]).sort((a, b) => a.line - b.line);
}

function files(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(entry => {
    if (entry.name === "qa-preview" || entry.name === "node_modules") return [];
    const rel = `${dir}/${entry.name}`;
    return entry.isDirectory() ? files(rel) : /\.(?:css|tsx?)$/.test(entry.name) ? [rel] : [];
  });
}

function scanAll() {
  const sizes = readScale(), out = {};
  const texts = DIRS.flatMap(files).sort().map(file => [file, fs.readFileSync(path.join(ROOT, file), "utf8")]);
  const vars = readVars(texts.map(([, text]) => text));
  for (const [file, text] of texts) {
    const hits = scanText(text, file.endsWith(".css"), sizes, vars);
    if (hits.length) out[file] = hits;
  }
  return out;
}

const count = hits => { const n = {}; for (const h of hits) n[h.size] = (n[h.size] ?? 0) + 1; return n; };

/** 比清單多的（新加的）、比清單少的（改掉了，清單要收小） */
function compare(now, allowed) {
  const more = [], less = [];
  for (const file of new Set([...Object.keys(now), ...Object.keys(allowed)])) {
    const a = count(now[file] ?? []), b = allowed[file] ?? {};
    for (const size of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = (a[size] ?? 0) - (b[size] ?? 0);
      if (d > 0) more.push({ file, size, extra: d, lines: now[file].filter(h => h.size === size).map(h => h.line) });
      if (d < 0) less.push({ file, size, left: a[size] ?? 0 });
    }
  }
  return { more, less };
}

module.exports = { readScale, scanText, scanAll, compare, count, LIST_FILE };

if (require.main === module) {
  const mode = process.argv[2] ?? "", now = scanAll();
  const allowed = fs.existsSync(LIST_FILE) ? JSON.parse(fs.readFileSync(LIST_FILE, "utf8")) : null;
  const total = o => Object.values(o).reduce((n, h) => n + (Array.isArray(h) ? h.length : Object.values(h).reduce((a, b) => a + b, 0)), 0);
  if (mode === "--list") for (const [file, hits] of Object.entries(now)) for (const h of hits) console.log(`${file}:${h.line} ${h.size}`);
  else if (mode === "--shrink") {
    const next = {};
    for (const [file, hits] of Object.entries(now)) for (const [size, n] of Object.entries(count(hits))) {
      const keep = allowed ? Math.min(n, allowed[file]?.[size] ?? 0) : n;
      if (keep) (next[file] ??= {})[size] = keep;
    }
    fs.writeFileSync(LIST_FILE, `{\n${Object.entries(next).map(([f, s]) => `  ${JSON.stringify(f)}: ${JSON.stringify(s)}`).join(",\n")}\n}\n`);
    console.log(`清單剩 ${total(next)} 處`);
  } else {
    const { more, less } = compare(now, allowed ?? {});
    if (mode === "--check") {
      for (const m of more) console.log(`${m.file}：${m.size} 多了 ${m.extra} 處（第 ${m.lines.join("、")} 行）`);
      if (more.length) { console.log("字級請用 styles/tokens.css 的 --type-*。"); process.exitCode = 1; }
      else console.log(`沒有新的級距外字級；還沒改的 ${total(now)} 處${less.length ? "，清單可以用 --shrink 收小" : ""}`);
    } else {
      const all = count(Object.values(now).flat());
      console.log(`還沒改的 ${total(now)} 處、${Object.keys(all).length} 種`);
      console.log(Object.entries(all).sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s}×${n}`).join("  "));
    }
  }
}
