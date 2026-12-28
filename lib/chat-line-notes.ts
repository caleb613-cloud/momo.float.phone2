// lib/chat-line-notes.ts — 一則訊息在提示詞、短期紀錄和記憶整理裡要一致的幾件事：
// 誰說的、在回哪一句、有沒有送達、是不是只給使用者看的錯誤提示。純函式。
import type { ChatMessage, ChatMessageRole } from "./chat-storage";

/** 這句在紀錄裡算誰說的：畫面上的樣子和角色記得的可以不同（現實橋、自訂 App） */
export function speakerRole(msg: Pick<ChatMessage, "role" | "mediaData">): ChatMessageRole {
  const role = msg.mediaData?.appHistoryRole;
  return role === "system" || role === "assistant" || role === "user" ? role : msg.role;
}

/** 「⚠️ 沒有收到回覆：…」這種：程式出錯時留給使用者看的，角色不會知道，也不是發生過的事 */
export function isTechnicalNotice(msg: Pick<ChatMessage, "role" | "content" | "mediaType">): boolean {
  return msg.role === "system" && (!msg.mediaType || msg.mediaType === "tool_notice") && /^\s*⚠️/.test(msg.content ?? "");
}

const REJECTED = "[系統標註：這條訊息已發出，但被對方拒收了]";
/** 封鎖期間被拒收的那句：每次出現都要看得出沒送達 */
export function withDeliveryNote(msg: Pick<ChatMessage, "role" | "status">, body: string): string {
  if (msg.role !== "assistant" || msg.status !== "rejected") return body;
  return body.trim() ? `${body}\n${REJECTED}` : REJECTED;
}

const CUT_NOTICE = /^\s*⚠️[^\n]*收到一半[^\n]*下面/;
const CUT_WITHIN_MS = 10 * 60_000;
export const CUT_NOTE = "（這則只收到前半就斷了，後面說了什麼不知道）";
/** 只收到前半的那幾則：提示寫在前面，斷掉的是那次回覆的最後一則 */
export function cutReplyIds(messages: ReadonlyArray<Pick<ChatMessage, "id" | "role" | "content" | "mediaType" | "createdAt" | "responseBatchId" | "responseRoundId">>): Set<string> {
  const ids = new Set<string>();
  messages.forEach((notice, at) => {
    if (!isTechnicalNotice(notice) || !CUT_NOTICE.test(notice.content)) return;
    let last: (typeof messages)[number] | undefined;
    for (let i = at + 1; i < messages.length && messages[i].role !== "user"; i++) {
      const msg = messages[i];
      if (msg.role !== "assistant") continue;
      const turn = last?.responseRoundId ?? last?.responseBatchId;
      if (last && turn ? (msg.responseRoundId ?? msg.responseBatchId) !== turn : Date.parse(msg.createdAt) - Date.parse(notice.createdAt) > CUT_WITHIN_MS) break;
      last = msg;
    }
    if (last) ids.add(last.id);
  });
  return ids;
}

/** 模型把整則回覆包在程式碼框裡：只拿掉最外面那層；裡面還有別的框就不動 */
export function unfenceReply(msg: Pick<ChatMessage, "role">, body: string): string {
  if (msg.role !== "assistant") return body;
  const inner = /^\s*```(?:text|txt|plaintext|markdown|md)?[ \t]*\n([\s\S]*?)\n?```\s*$/.exec(body)?.[1];
  return inner !== undefined && !inner.includes("```") ? inner : body;
}

export const RETRACTED_PREVIEW = "已撤回的訊息";
const QUOTE_HEAD = /^（回覆[^「）]*「([^」]*)」）\s*|^（回覆一則已收回的訊息）\s*/;

/** 引用回覆：寫明在回哪一句。只有「好」的時候，差在引用哪一句意思就相反 */
export function quoteHead(msg: Pick<ChatMessage, "mediaType" | "mediaData">, nameOf: (role: ChatMessageRole | undefined, id: string | undefined) => string): string {
  if (msg.mediaType !== "quote") return "";
  const preview = msg.mediaData?.quotePreview?.replace(/\s+/g, " ").trim();
  if (!preview) return "";
  if (preview === RETRACTED_PREVIEW) return "（回覆一則已收回的訊息）";
  const who = nameOf(msg.mediaData?.quoteRole, msg.mediaData?.quoteMessageId);
  return `（回覆${who ? `${who}說的` : ""}「${preview.replace(/[「」]/g, "'")}」）`;
}
/** 拿掉「（回覆…）」，只留這個人自己說的 */
export const withoutQuoteHead = (text: string): string => text.replace(QUOTE_HEAD, "");
/** 被回覆的那句；不是引用就空的 */
export const quotedText = (text: string): string => QUOTE_HEAD.exec(text)?.[1] ?? "";
