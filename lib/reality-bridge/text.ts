// 現實橋的文字：套句式、找出 {{char}} 是誰。純函式。
import type { BridgeRuleActions } from "./types";

/** 只換句式裡寫的 {payload}、{type}；送進來的內容照原樣放，裡面剛好有 {type} 或 $& 也不動 */
export function fillBridgeTemplate(template: string, item: { type: string; payload: string }): string {
  return template.replace(/\{(payload|type)\}/g, (_, key: "payload" | "type") => item[key]);
}

/** 沒有寫明對象的動作（日曆、通知、回傳）裡，{{char}} 指哪位：選了就照選的；沒選，這條聯動只跟一位角色有關才用那位 */
export function bridgeCharacterId(actions: BridgeRuleActions): string | undefined {
  if (actions.calendar?.characterId) return actions.calendar.characterId;
  const ids = new Set([actions.chat, actions.memory, actions.timeline, actions.card].map(action => action?.characterId).filter(Boolean));
  return ids.size === 1 ? [...ids][0] : undefined;
}
