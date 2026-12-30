// lib/call-idle-label.ts — 通話接通後的提示。語音、視訊、群通話共用。

/** 輪到使用者說話時，標題下面那行。還沒有人說過話就提醒可以先開口；小螢幕視訊只放得下四個字，不要再加長 */
export function callIdleLabel({ spoken, typing, normal }: { spoken: boolean; typing: boolean; normal: string }): string {
  return spoken ? normal : typing ? "可以打字" : "可以先說";
}

/** 沒設語音 API：放在字幕最上面，只給人看，不存進聊天也不送給他 */
export const CALL_NO_VOICE_NOTE = "沒設語音，他說話只會有字。";
