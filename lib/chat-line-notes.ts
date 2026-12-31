// lib/chat-line-notes.ts — 一則訊息在提示詞、短期紀錄和記憶整理裡要一致的幾件事：
// 誰說的、在回哪一句、有沒有送達、是不是只給使用者看的錯誤提示。純函式。
import { neutralCallEnd } from "./call-marker";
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

/** 沒收到回覆的那幾種。不含：收到一半的、動作沒做成的、會自己再試或自己發生的（追發、主動聯絡、經期關心…） */
const REPLY_FAILED = /^\s*⚠️\s*(?:回覆失敗|沒有收到回覆|傳送失敗|重試失敗|後臺回覆失敗|上次的回覆還沒收到|這次沒有收到他說的話|這次的回覆沒有一段對得上)/;
export const isReplyFailureLine = (content: string | undefined): boolean => REPLY_FAILED.test(content ?? "");
export const isReplyFailure = (msg: Pick<ChatMessage, "role"> & Partial<Pick<ChatMessage, "content" | "mediaType" | "toolExecutionId">>): boolean =>
  msg.role === "system" && (!msg.mediaType || msg.mediaType === "tool_notice") && !msg.toolExecutionId && isReplyFailureLine(msg.content);
/** 沒回成留下的那行不算說過話：判斷她這次有沒有傳新訊息、最後一句是什麼時略過，重新生成才跟第一次一樣 */
export function lastRealMessage<T extends Parameters<typeof isReplyFailure>[0]>(history: readonly T[]): T | undefined {
  for (let i = history.length - 1; i >= 0; i -= 1) if (!isReplyFailure(history[i])) return history[i];
  return undefined;
}

const REJECTED = "[系統標註：這條訊息已發出，但被對方拒收了]";
type MediaFields = Partial<Pick<ChatMessage, "mediaType" | "mediaUrl" | "mediaData">>;
export const isVideoMessage = (msg: MediaFields): boolean =>
  msg.mediaType === "video" || (msg.mediaType === "media_file" && msg.mediaData?.fileType === "video");
/** 她在「照片和影片」刪掉的：圖沒了、話還在，寫明現在看不到 */
export function withMediaDeletedNote(msg: MediaFields, body: string): string {
  if (!msg.mediaData?.mediaDeletedAt || msg.mediaUrl) return body;
  const note = `[系統標註：這${isVideoMessage(msg) ? "部影片" : "張照片"}已經刪掉，現在看不到了]`;
  return body.trim() ? `${body}\n${note}` : note;
}

/** 封鎖期間被拒收的那句：每次出現都要看得出沒送達；照片影片刪掉的也在這裡註明；通話結束寫成中性的 */
export function withDeliveryNote(msg: Pick<ChatMessage, "role" | "status"> & Partial<Pick<ChatMessage, "content">> & MediaFields, text: string): string {
  const body = withMediaDeletedNote(msg, neutralCallEnd(msg, text));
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
export const DELETED_PREVIEW = "已刪除的訊息";
const QUOTE_HEAD = /^（回覆[^「）]*「([^」]*)」）\s*|^（回覆一則已收回的訊息）\s*/;

/** 引用回覆：寫明在回哪一句。只有「好」的時候，差在引用哪一句意思就相反 */
export function quoteHead(msg: Pick<ChatMessage, "mediaType" | "mediaData">, nameOf: (role: ChatMessageRole | undefined, id: string | undefined) => string): string {
  if (msg.mediaType !== "quote") return "";
  const preview = msg.mediaData?.quotePreview?.replace(/\s+/g, " ").trim();
  if (!preview) return "";
  if (preview === RETRACTED_PREVIEW) return "（回覆一則已收回的訊息）";
  if (preview === DELETED_PREVIEW) return "（回覆較早的一則訊息）";
  const who = nameOf(msg.mediaData?.quoteRole, msg.mediaData?.quoteMessageId);
  return `（回覆${who ? `${who}說的` : ""}「${preview.replace(/[「」]/g, "'")}」）`;
}
/** 拿掉「（回覆…）」，只留這個人自己說的 */
export const withoutQuoteHead = (text: string): string => text.replace(QUOTE_HEAD, "");
/** 被回覆的那句；不是引用就空的 */
export const quotedText = (text: string): string => QUOTE_HEAD.exec(text)?.[1] ?? "";

/** 她在那個地方用的是別的身分時寫明，不然「小雨：我是小晴」看起來像兩個人。同名或沒設就照現在的名字 */
export function userSpeaker(nameHere: string, nameThere: string | null | undefined, where: string): string {
  const there = nameThere?.trim();
  return !there || there === nameHere.trim() ? nameHere : `${nameHere}（在${where}用的名字是${there}）`;
}

const ACTED = /\[我(?=(?:向.+?)?(?:發起|发起)|向|結束|结束|挂断|掛斷|拒絕|拒绝|取消|拍了拍)/g;
/** 「[我向阿青發起了語音通話]」換成名字：別的 App 讀到時，「我」「你」分不出是誰 */
export const withActorName = (text: string, speaker: string): string => text.replace(ACTED, () => `[${speaker}`);
