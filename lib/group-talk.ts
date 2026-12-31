// lib/group-talk.ts — 線上打字群聊（圍觀群也是）怎麼說話：禁止的事只講一次，放在最新訊息旁邊的「這一輪照做」。
// 每一條跟私聊同一份（private-talk），長短也照私聊那句。私聊格式自己帶進來、群聊原本沒有的兩截（冠封號、每輪同樣則數）不加。
// 通話、線下、自訂 App 不用這份。原本在哪、現在在哪：docs/slim-talk/group.md（測試照同一份對）。
import { HINTS_MAX, pickHints, type Hint } from "./private-hints";
import { PRIVATE_TURN_LINES } from "./private-talk";

export const GROUP_TURN_HEAD = "### 這一輪照做";
const ONLY_GROUP: ReadonlyArray<readonly [string, string]> = [
  ["- 則數、快慢照個性跟著", "- 則數、快慢照各自的個性跟著"],
  ["說完就停。禁止每次長篇、每輪都差不多幾則、每則都是工整完整的一句、直接", "說完就停。有長有短，禁止每次長篇、直接"],
  ["禁止因為對方提到某件事就冠封號，禁止無故叫大當家、老大、大科學家、大工程師、大小姐", "禁止無故叫大當家、老大、大科學家、大小姐"],
];
export const GROUP_TURN_LINES: readonly string[] = PRIVATE_TURN_LINES.map(line => ONLY_GROUP.reduce((text, [from, to]) => text.replace(from, to), line));

export type GroupHint = Hint & { /** 在講哪個成員；沒有就是全群的 */ who?: string };
/** 同一個毛病好幾個成員都犯：併成一條，名字寫在一起 */
function sameTogether(hints: readonly GroupHint[]): Hint[] {
  const kept: Array<{ kind: Hint["kind"]; parts: string[]; names: string[] }> = [];
  for (const { kind, text, who } of hints) {
    const parts = who ? text.split(who) : [text], same = who && kept.find(item => item.kind === kind && item.names.length && item.parts.join("\u0000") === parts.join("\u0000"));
    if (same) same.names.push(who); else kept.push({ kind, parts, names: who ? [who] : [] });
  }
  return kept.map(({ kind, parts, names }) => ({ kind, text: parts.join(names.join("、")) }));
}
/** 全群合起來最多三條，重要的先；others：改聊哪幾類，還有空位才算（要翻日程，比較慢） */
export function pickGroupHints(hints: readonly GroupHint[], others: () => GroupHint[]): Hint[] {
  const picked = pickHints(sameTogether(hints));
  return picked.length < HINTS_MAX ? pickHints([...picked, ...sameTogether(others())]) : picked;
}
