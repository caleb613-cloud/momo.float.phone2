// lib/save-gate.ts — 補寫過還是存不進手機時，先別花 API：生成好的一關掉就可能不見。
// 她自己按的：第一次先說明，兩分鐘內再按一次就照做。背景自動的：一律不送，等存得進去再說。
import { stuckWrites } from "./durable-table";

const AGAIN_MS = 2 * 60_000;
/** 按下去到真的送出（要先想記憶、組提示詞）最多隔這麼久還算她自己按的 */
const TAP_MS = 30_000;
let lastTap = 0;
let warnedAt = 0;
/** 她說照做之後的兩分鐘：一件事要分好幾次送的，不會做到一半又被擋 */
let goUntil = 0;
let off = false;
/** 測試用：假的資料庫只有一部分功能，本來就存不進去 */
export const turnOffSaveGateForTest = (): void => { off = true; };

if (typeof document !== "undefined") document.addEventListener?.("pointerdown", () => { lastTap = Date.now(); }, { capture: true, passive: true });

/** 可以送就回 null；不行就回要給她看的話 */
export function savingBlocked(now = Date.now()): string | null {
  if (off) return null;
  const kind = stuckWrites();
  if (!kind) { warnedAt = 0; goUntil = 0; return null; }
  if (now < goUntil) return null;
  const tapped = now - lastTap <= TAP_MS;
  if (tapped && warnedAt && now - warnedAt <= AGAIN_MS && lastTap > warnedAt) { goUntil = now + AGAIN_MS; return null; }
  if (tapped && !(warnedAt && now - warnedAt <= AGAIN_MS)) warnedAt = now;
  const how = kind === "full" ? "手機空間滿了，先到「設定 › 資料管理」清掉用不到的圖片" : "先關掉另一個 Float，或等上面那行字消失";
  return `現在存不進手機，生成好也可能不見，所以先沒有送出。${how}。還是要現在生成，就再按一次`;
}
