// 短數字框：全站同一個大小；有新的沒掛上、或哪一頁把大小蓋掉，都要抓到
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { numberLimitNote } from "../../lib/number-draft";

const walk = (dir: string, end: string): string[] => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path, end) : path.endsWith(end) ? [path.replace(/\\/g, "/")] : [];
});
/** 不是短數字的：金額、卡號、驗證碼照各頁原本的。檔案 → 幾格 */
const OTHERS: Record<string, number> = {
  "components/chat/char-wallet-section.tsx": 1, "components/chat/rich-input-modals.tsx": 1, "components/chat/wallet-panel.tsx": 3,
  "components/ledger/ledger-app.tsx": 2, "components/shopping/black-market-app.tsx": 1, "components/reality-bridge-app.tsx": 1,
};

test("短數字的輸入框都掛共用的樣子；不掛的只有金額、卡號、驗證碼", () => {
  const left: Record<string, number> = {};
  for (const file of [...walk("components", ".tsx"), ...walk("app", ".tsx")].filter(f => !f.includes("qa-preview"))) {
    const text = readFileSync(file, "utf8");
    for (const [tag] of text.matchAll(/<(?:input|Input)\b[\s\S]*?\/>/g)) {
      if (/type="number"|inputMode="(?:numeric|decimal)"/.test(tag) && !/\bnum-field\b/.test(tag)) left[file] = (left[file] ?? 0) + 1;
    }
  }
  assert.deepEqual(left, OTHERS);
});

test("大小只寫在 num-field.css：字級、高度、寬度都鎖住，別的地方不能再蓋", () => {
  const own = readFileSync("styles/num-field.css", "utf8");
  for (const rule of [/width: calc\([^;]+ !important/, /font-size: calc\(13px \* var\(--app-text-scale, 1\)\) !important/, /height: auto !important/, /padding-block: 4px !important/, /line-height: 1\.5 !important/]) assert.match(own, rule);
  for (const file of walk("styles", ".css").filter(f => !f.endsWith("num-field.css"))) {
    for (const [, selector, body] of readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]*\.num-field[^{}]*)\{([^{}]*)/g)) {
      assert.doesNotMatch(body, /(?:^|[;\s])(?:(?:min-|max-)?(?:width|height|inline-size|block-size)|font-size|font|padding[\w-]*|line-height)\s*:/, `${file} ${selector.trim()}`);
    }
  }
  const spelled = [...walk("components", ".tsx")].flatMap(file => [...readFileSync(file, "utf8").matchAll(/className="([^"]*\bnum-field\b[^"]*)"/g)].filter(([, cls]) => /(?:^|\s)!?(?:w|h|min-h|min-w)-(?!0)|(?:^|\s)!/.test(cls)).map(([, cls]) => `${file} ${cls}`));
  assert.deepEqual(spelled, []);
});

test("填超過範圍的提醒：太大、太小才寫；空白和看不懂的不寫", () => {
  const days = { min: 1, max: 70 };
  assert.equal(numberLimitNote("99", days, "天"), "最多 70 天"); assert.equal(numberLimitNote("0", days, "天"), "最少 1 天"); assert.equal(numberLimitNote("99", days), "最多 70");
  for (const text of ["1", "70", "", " ", "abc"]) assert.equal(numberLimitNote(text, days, "天"), "", text);
});
