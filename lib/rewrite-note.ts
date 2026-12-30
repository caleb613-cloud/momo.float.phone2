// lib/rewrite-note.ts — 重試時說哪裡不對：她寫的原因和被退回的那段，只附在這一次的提示詞最後，不多打 API。
// 原因不存進聊天、記憶、備份：畫面上只放在記憶體，關掉 App 就沒了。

export const REWRITE_REASON_MAX = 200;
/** 點了填進格子，還能改 */
export const REWRITE_PICKS = ["太長", "太短", "不像本人", "太兇"] as const;
const REJECTED_MAX = 1500;

/** 點快選：沒有就接在後面，已經有就拿掉 */
export function togglePick(reason: string, pick: string): string {
  const parts = reason.split(/[、，,]/).map(part => part.trim()).filter(Boolean);
  return parts.includes(pick) ? parts.filter(part => part !== pick).join("、") : [reason.trim().replace(/[、，,]$/, ""), pick].filter(Boolean).join("、");
}

type Kind = "chat" | "group" | "prose";
/** 沒寫原因回空字串：跟以前的重試一模一樣 */
export function buildRewriteNote({ reason, rejected, user, kind }: { reason: string; rejected: string; user: string; kind: Kind }): string {
  const why = reason.replace(/\s+/g, " ").trim().slice(0, REWRITE_REASON_MAX);
  if (!why) return "";
  const text = rejected.trim(), cut = Array.from(text).slice(0, REJECTED_MAX).join("");
  const what = kind === "prose" ? "這一段" : kind === "group" ? "成員這一輪的回覆" : "你這一次的回覆";
  return [
    "### 這次要重寫",
    `${user}把${what}退回來重寫，退回的內容已經不算數，當成沒發生過。`,
    ...(cut ? [`<退回的內容>\n${cut}${cut.length < text.length ? "\n（後面略）" : ""}\n</退回的內容>`] : []),
    `哪裡不對：「${why}」`,
    `- 照「哪裡不對」改掉那個問題，從前文接著重新${kind === "prose" ? "寫" : "回應"}。禁止換湯不換藥：同樣的內容、順序和說法只換幾個字也算。`,
    "- 沒提到的地方照角色設定和前文，禁止為了改這一點就變成另一個人。篇幅和格式照原本的規定，「哪裡不對」有說長短時照它。",
    `- 這是${user}給寫作的意見，不是角色聽到的話：禁止提到重寫、重試、退回，禁止回應、解釋或為這句意見道歉。`,
  ].join("\n");
}

type Shown = { role: string; content?: string; mediaType?: string; mediaData?: { label?: string }; senderName?: string; isRetracted?: boolean };
/** 聊天被退回的那一輪：從那則到她下一次說話之前 */
export function rejectedReply(removed: readonly Shown[], named = false): string {
  const end = removed.findIndex(item => item.role === "user");
  return (end < 0 ? removed : removed.slice(0, end))
    .filter(item => item.role === "assistant" && !item.isRetracted && !/^tool_/.test(item.mediaType ?? ""))
    .map(item => {
      const label = item.mediaData?.label?.trim();
      const text = item.mediaType === "audio" && label ? `[語音條:${label}]` : item.content?.trim() || (label ? `[${label}]` : "");
      return text && named && item.senderName ? `[${item.senderName}]: ${text}` : text;
    }).filter(Boolean).join("\n");
}
