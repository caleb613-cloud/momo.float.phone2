// 線下、劇情送出前，內建文風的行會搬到最後那段或收成一句（lib/prompt-fold.ts）：測試數「這一條送了幾次」時，兩種寫法都算。
import { FOLD_IN_PLACE, FOLD_TO_TURN } from "../../../lib/prompt-fold";

const OTHER: ReadonlyArray<readonly [string, string]> = [
  ["- 念頭混在動作和對話裡", "念頭寫完就往下走，禁止接著反省或講道理，或拿過去的創傷"], ["- 禁止套霸總", "把人設的形容詞直接念出來、寫久了變成另一個人"],
  ["- 禁止代寫使用者的想法", "台詞、動作、表情、想法或決定"], ["- 告白、質問、攤牌", "寫到那裡就停，禁止跳過或一句話帶過"], ["- 禁止大陸用語：", "也禁止說：質量（指品質）、軟件"],
];
/** 這一條（出廠的整行）在整包裡送了幾次 */
export function timesSent(text: string, rule: string): number {
  const times = (part: string) => text.split(part).length - 1;
  const moved = FOLD_TO_TURN.find(fold => rule.startsWith(fold.start));
  const to = moved ? `- ${moved.to}` : FOLD_IN_PLACE.find(fold => rule.startsWith(fold.start))?.to ?? OTHER.find(([start]) => rule.startsWith(start))?.[1];
  return times(rule) + (to ? times(to) : 0);
}
