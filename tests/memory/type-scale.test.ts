// 全站字級：新畫面只能用 styles/tokens.css 的 --type-*；還沒改的舊值列在清單裡，只能變少
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

type Hit = { line: number; size: string };
type Listed = Record<string, Record<string, number>>;
const scale = createRequire(import.meta.url)("../../scripts/qa/type-scale.cjs") as {
  readScale(): Record<string, number>; scanText(text: string, isCss: boolean): Hit[]; scanAll(): Record<string, Hit[]>;
  compare(now: Record<string, Hit[]>, allowed: Listed): { more: { file: string; size: string }[]; less: { file: string; size: string }[] };
  LIST_FILE: string;
};
const sizes = (text: string, isCss = true) => scale.scanText(text, isCss).map(hit => hit.size);

test("最多七級，由小到大，每一級至少差 2", () => {
  const steps = Object.values(scale.readScale());
  assert.equal(steps.length, 7);
  steps.slice(1).forEach((n, i) => assert.ok(n - steps[i] >= 2, `${steps[i]} → ${n}`));
});

test("沒有清單以外的字級；改掉舊的要把清單收小（node scripts/qa/type-scale.cjs --shrink）", () => {
  const { more, less } = scale.compare(scale.scanAll(), JSON.parse(readFileSync(scale.LIST_FILE, "utf8")) as Listed);
  assert.deepEqual(more, []);
  assert.deepEqual(less, []);
});

test("級距外的寫法都抓得到：CSS、縮寫、行內、Tailwind、舊的 ts-、變數繞一圈", () => {
  assert.deepEqual(sizes(".a { font-size: calc(12.5px * var(--app-text-scale, 1)); }"), ["12.5px"]);
  assert.deepEqual(sizes(".a { font: 400 14px/1.5 var(--x); }"), ["14px"]);
  assert.deepEqual(sizes(".a { font-size: .8rem; }"), ["0.8rem"]);
  assert.deepEqual(sizes(".a { font-size: var(--my); --my: 12px; }"), ["--my"]);
  assert.deepEqual(sizes(".a { font-size: calc(var(--type-typo) * 1); }"), ["--type-typo"]);
  assert.deepEqual(sizes('<b style={{ fontSize: 12 }} />', false), ["12px"]);
  assert.deepEqual(sizes('<b className="text-[14px] ts-12" />', false), ["14px", "ts-12"]);
});

test("用共用變數、剛好在級距上、註解裡的、寫了例外原因的都放行；行高不算", () => {
  assert.deepEqual(sizes(".a { font: 400 calc(var(--type-help) * var(--app-text-scale, 1))/18px serif; }"), []);
  assert.deepEqual(sizes(".a { font-size: 13px; } /* font-size: 12px */"), []);
  assert.deepEqual(sizes(".a { font-size: 48px; } /* 字級例外：封面 */"), []);
  assert.deepEqual(sizes(".a { font-size: var(--my); --my: calc(var(--type-body) * 1); }"), []);
});

test("多一處就擋下來；清單只會變少", () => {
  const hit = (size: string) => ({ line: 1, size });
  assert.equal(scale.compare({ "a.css": [hit("12px"), hit("12px")] }, { "a.css": { "12px": 1 } }).more.length, 1);
  assert.equal(scale.compare({ "b.css": [hit("12px")] }, {}).more.length, 1);
  assert.equal(scale.compare({}, { "a.css": { "12px": 1 } }).less.length, 1);
});

test("級數只放大小，倍率用的時候才乘：設在哪一層都跟著放大", () => {
  const files = ["ledger", "chat-list", "chat-info-art", "chat-tabbar", "home-glass", "components"].map(name => `styles/${name}.css`).filter(existsSync);
  for (const file of files) for (const [use] of readFileSync(file, "utf8").matchAll(/[^\s:(]*\(?var\(--type-[a-z]+\)[^;}/]*/g)) assert.match(use, /^calc\(var\(--type-[a-z]+\) \* var\(--app-text-scale, 1\)\)/, `${file} ${use}`);
});
