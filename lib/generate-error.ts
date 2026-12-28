// lib/generate-error.ts — 生成失敗的視窗要寫什麼：分清楚沒連上、回了但讀不懂、什麼都沒回、真的沒有結果，並說能不能直接重試。
import { explainProviderError, settingsPageForMessage } from "./provider-error-text";

export type GenerateErrorKind = "connection" | "unreadable" | "blank" | "nothing" | "other";

/** 搜尋真的沒有結果時的說法；視窗靠這個開頭認得 */
const NOTHING_FOUND = "這次沒有找到";
export const nothingFoundText = (query: string) => `${NOTHING_FOUND}「${query}」相關的商品`;

/** pageTitle：畫面自己帶的標題；只有它說的跟實際原因一致才用 */
export function explainGenerateError(error: string, pageTitle?: string): { kind: GenerateErrorKind; title: string; text: string } {
  const raw = error.trim();
  if (raw.startsWith(NOTHING_FOUND)) return { kind: "nothing", title: "沒有相關結果", text: `${raw}。換個說法再搜一次。` };
  // 畫面標題寫「無法解析」，但其實是別的原因時不用它
  const own = pageTitle && !pageTitle.includes("解析") ? pageTitle : "";
  if (/返回為空|模型沒有回應/.test(raw)) return { kind: "blank", title: own || "這次沒有收到內容", text: "模型回了空白。可以直接再試一次；常發生就換模型。" };
  if (/已保留上次內容|先顯示真實資料/.test(raw)) return { kind: "unreadable", title: own || "這次的內容讀不懂", text: `${raw}。可以直接再試一次。` };
  if (/無法解析|未找到有效的|回應缺少|內容被截斷/.test(raw)) {
    return { kind: "unreadable", title: pageTitle || "這次的內容讀不懂", text: "模型有回，但格式不對，讀不出來。跟網路和 API 設定無關，可以直接再試一次；常發生就換模型。" };
  }
  const explained = /未找到可用的 API/.test(raw) ? "還沒有可用的 API，先到「API 設定」加一組" : explainProviderError(raw);
  if (explained || settingsPageForMessage(raw)) return { kind: "connection", title: own || "這次沒有連上", text: explained ?? raw };
  return { kind: "other", title: own || "這次沒有完成", text: raw.length > 120 ? `${raw.slice(0, 120)}…` : raw };
}
