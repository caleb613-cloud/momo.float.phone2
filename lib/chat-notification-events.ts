import { unwrapModelFence } from "./model-wrap";

export const CHAT_MESSAGE_NOTICE_EVENT = "ai-chat-message-notice";
export const CHAT_OPEN_SESSION_EVENT = "ai-chat-open-session";

/** 通知上的字：整段包在程式碼框裡的，拿掉外框 */
export function noticeText(content: string): string {
  return unwrapModelFence(content).replace(/^\s*`{3}[\w-]*\s*$/gm, "").trim();
}

export type ChatMessageNoticeDetail = {
  sessionId: string;
  body: string;
  senderName?: string;
  avatar?: string | null;
  isGroup?: boolean;
  /** 提示音設定的“測試彈窗”：即使正在檢視該會話也照樣彈出橫幅 */
  isTest?: boolean;
};

export function dispatchChatMessageNotice(detail: ChatMessageNoticeDetail): void {
  if (typeof window === "undefined") return;
  const body = detail.body.trim();
  if (!detail.sessionId || !body) return;
  window.dispatchEvent(new CustomEvent(CHAT_MESSAGE_NOTICE_EVENT, {
    detail: { ...detail, body },
  }));
}

// 開啟聯絡人 tab 的「新增朋友」頁並預載指定角色資料（名片點選新增）
export const CHAT_OPEN_ADD_CONTACT_EVENT = "ai-chat-open-add-contact";

export function dispatchOpenAddContact(characterId: string): void {
  if (typeof window === "undefined" || !characterId) return;
  window.dispatchEvent(new CustomEvent(CHAT_OPEN_ADD_CONTACT_EVENT, { detail: { characterId } }));
}
