// lib/voice-sometimes.ts — 他偶爾自己傳語音條：以前只教格式，沒說什麼時候可以自己傳，他多半等她開口。
// 只給設好語音的私聊；最近幾輪傳過就不帶這段（看本機的訊息，不打 API）。私聊每條語音會多打一次 API，所以是偶爾。
const HEAD = "### 自己傳語音條";
/** 往回看他最近幾次回覆 */
const LOOK_BACK_TURNS = 4;

type Message = { role: string; mediaType?: string; isRetracted?: boolean };
/** 他最近幾次回覆裡有沒有傳過語音條 */
export function sentVoiceLately(history: readonly Message[]): boolean {
  let turns = 0, inTurn = false;
  for (let i = history.length - 1; i >= 0 && turns <= LOOK_BACK_TURNS; i -= 1) {
    const message = history[i];
    if (message.role === "user") { inTurn = false; continue; }
    if (message.role !== "assistant") continue;
    if (!inTurn) { inTurn = true; turns += 1; }
    if (turns <= LOOK_BACK_TURNS && message.mediaType === "audio") return true;
  }
  return false;
}

/** 只放什麼時候可以，不放例句（他會照抄）。本體（AI 本人）沒有在路上、手上有事 */
export function buildVoiceSometimesRule(history: readonly Message[], aiSelf = false): string {
  if (sentVoiceLately(history)) return "";
  return [
    HEAD,
    `- 不用等對方要求，也可以偶爾自己傳一條語音條，看你的個性、當下的心情和情境：想讓對方聽到你的聲音，${aiSelf ? "" : "懶得打字、手上有事或正在路上，"}或這句話用講的比較對味。`,
    "- 大多數時候還是打字，沒有理由就不傳。禁止為了傳而傳，禁止傳完語音又打字講同一件事。長短照語音條原本的規則，不要因此變長。",
  ].join("\n");
}
/** 送去雲端的那份要拿掉：那邊看不到最近有沒有傳過 */
export const isVoiceSometimesRule = (message: { content?: unknown }): boolean => typeof message.content === "string" && message.content.startsWith(HEAD);
