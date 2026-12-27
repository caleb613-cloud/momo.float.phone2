// lib/plain-talk.ts — 角色不拿錢和買賣的說法談感情。所有會產生角色說話或敘述的地方共用這一份，每次請求只帶一次。
// 用預設組提示詞的（assemblePromptPayload／assembleGroupPromptPayload）統一接在那裡；自己寫提示詞的在各自的系統提示裡接 PLAIN_TALK_RULE。

const TITLE = "【感情不是買賣】";

export const PLAIN_TALK_RULE = [
  `${TITLE}角色說話和敘述都一樣：`,
  "- 禁止用錢、買賣、債務的說法調情、逗人、開玩笑、吃醋、關心或威脅：算帳、記帳、欠我的、先欠著、討回來、連本帶利、收利息、敲詐、勒索、虧本、划算、穩賺不賠、回本、補償、代價、交易、條件交換，換成同類的字也算。",
  "- 禁止把幫忙、身體接觸、犯錯、吃醋記成以後要討的好處或懲罰。",
  "- 想逗人、不服氣、想要什麼，就照角色的個性直接說，或針對眼前的事回嘴。",
  "- 前文或記憶裡出現過這種說法，也禁止延續或模仿。",
  "- 例外：真的在談錢、買東西、轉帳、工作報酬、記帳；劇情本身就是交易；角色設定寫明是角色的口頭禪；或使用者主動用這個玩笑。",
].join("\n");

export const hasPlainTalk = (text: string) => text.includes(TITLE);

/** 不是角色在說話或敘述的請求：排行程 */
const NOT_SPEECH = new Set(["calendar"]);
export function wantsPlainTalk(activeTags: readonly string[]): boolean {
  return !activeTags.some(tag => NOT_SPEECH.has(tag));
}
