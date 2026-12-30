// lib/api-failure.ts
// 測試 API 失敗時，照「哪裡要改」分開說：金鑰、網址、模型名稱、額度。原始錯誤另外收著給「看詳細」，金鑰先拿掉。

import { withoutSecrets } from "./plain-error";
import { explainProviderError, normalizeProviderErrorText, rawErrorMessage } from "./provider-error-text";

export type ApiFailureKind = "key" | "url" | "model" | "quota" | "busy" | "other";
export type ApiFailure = {
    kind: ApiFailureKind;
    text: string;
    /** 原始錯誤（已拿掉金鑰和完整網址） */
    detail: string;
    /** 再送一次也一樣，不用接著試 */
    stop: boolean;
};

const TEXTS: Record<Exclude<ApiFailureKind, "other">, string> = {
    key: "金鑰不對，到服務商那邊重新複製一次再貼上",
    url: "網址不對，或這個網址連不上。確認手機有網路，再檢查網址",
    model: "模型名稱不對，照服務商寫的名字再填一次",
    quota: "額度用完了，到服務商那邊儲值或換一組金鑰",
    busy: "請求太密或額度用完了，等一分鐘再試",
};

function kindOf(raw: string, name: string): ApiFailureKind {
    const text = normalizeProviderErrorText(raw);
    const status = Number(/(?:Error|錯誤|HTTP|status)[^\d\n]{0,3}([1-5]\d{2})\b/i.exec(text)?.[1] ?? 0);
    if (status >= 400) {
        if (status === 402 || /insufficient|exceeded your current quota|quota exceeded|(?:credit|account) balance|billing|餘額|余额|欠費|欠费|額度不足|额度不足/i.test(text)) return "quota";
        if (status === 429) return "busy";
        // 有的服務商金鑰錯了回 400
        if (status === 401 || /(?:invalid|incorrect|valid|wrong|expired|missing)[^"\n]{0,20}(?:api[ _-]?key|token)|(?:api[ _-]?key|token)[^"\n]{0,20}(?:invalid|incorrect|expired|not valid)/i.test(text)) return "key";
        if (/model|模型|渠道/i.test(text) && !/context|too long|too many tokens|maximum/i.test(text) && /not|invalid|unknown|no such|no available|exist|support|access|不存在|無效|找不到|不支援|無可用/i.test(text)) return "model";
        if (status === 403) return "key";
        if (status === 404 || status === 405) return "url";
        return "other";
    }
    if (/未返回向量|沒給向量|無可用向量模型/.test(text)) return "model";
    if (name === "AbortError" || name === "TimeoutError" || /逾時|超時|timed? ?out|aborted/i.test(text)) return "other";
    if (/Failed to fetch|NetworkError|Network Error|Load failed|fetch failed|connection was lost|Unexpected token|Unrecognized token|not valid JSON|JSON Parse error|JSON\.parse|Invalid URL/i.test(text)) return "url";
    return "other";
}

export function explainApiFailure(error: unknown, key = ""): ApiFailure {
    const raw = rawErrorMessage(error), name = error instanceof Error ? error.name : "";
    const kind = kindOf(raw, name);
    // 短金鑰、放進網址時轉過碼的，withoutSecrets 不一定認得，先自己拿掉
    const trimmed = key.trim();
    const hide = (text: string) => withoutSecrets(
        trimmed ? text.split(trimmed).join("（金鑰）").split(encodeURIComponent(trimmed)).join("（金鑰）") : text, trimmed);
    const plain = kind === "other"
        ? (explainProviderError(error) ?? "沒有成功，再試一次").replace(/，?(?:或)?到「API 設定」[^，；（。]*/g, "")
        : kind === "key" && /(?:Error|錯誤|HTTP|status)[^\d\n]{0,3}403\b/i.test(raw) ? "金鑰沒有權限，或所在地區沒開放，換一組試試"
        : TEXTS[kind];
    return { kind, text: hide(plain), detail: hide(raw).slice(0, 600), stop: ["key", "url", "quota", "busy"].includes(kind) };
}
