// lib/group-talk.ts — 線上打字群聊（圍觀群也是）怎麼說話：禁止的事只講一次，放在最新訊息旁邊的「這一輪照做」。
// 每一條在 private-talk 的 GROUP_TURN_LINES，長短也照私聊那句；這裡只管標題和「有犯才送」的提示怎麼挑（通話也用同一套挑法）。
// 原本在哪、現在在哪：docs/slim-talk/group.md（測試照同一份對）。
import { HINTS_MAX, pickHints, type Hint } from "./private-hints";

export const GROUP_TURN_HEAD = "### 這一輪照做";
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
