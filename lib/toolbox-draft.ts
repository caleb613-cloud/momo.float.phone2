// 聊天工具箱編輯視窗用的純函式：草稿寫回、欄位檢查、連線錯誤說明。
import type { McpServerConfig } from "./settings-types";

/**
 * 按「完成」時把草稿寫回最新清單：只換這一筆，而且只套用視窗裡真的改過的欄位
 * （視窗開著時背景更新過的欄位，例如續期後的權杖，保留最新值）。
 * 沒改、或這筆已經不在清單裡，原樣回傳 latest。
 */
export function mergeDraftIntoList<T extends { id: string; updatedAt?: number }>(
    latest: T[],
    original: T,
    draft: T,
    now: number,
): T[] {
    const patch: Record<string, unknown> = {};
    const before = original as Record<string, unknown>;
    const after = draft as Record<string, unknown>;
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) patch[key] = after[key];
    }
    if (Object.keys(patch).length === 0 || !latest.some(item => item.id === original.id)) return latest;
    return latest.map(item => item.id === original.id ? { ...item, ...(patch as Partial<T>), updatedAt: now } : item);
}

/** OAuth 授權會寫進 MCP 設定的欄位。 */
export function pickMcpOAuthFields(server: McpServerConfig): Partial<McpServerConfig> {
    return {
        accessToken: server.accessToken,
        refreshToken: server.refreshToken,
        tokenExpiresAt: server.tokenExpiresAt,
        oauthClientId: server.oauthClientId,
        oauthClientSecret: server.oauthClientSecret,
        oauthTokenEndpoint: server.oauthTokenEndpoint,
        oauthAuthorizationEndpoint: server.oauthAuthorizationEndpoint,
        oauthRegistrationEndpoint: server.oauthRegistrationEndpoint,
        oauthAuthorizationServer: server.oauthAuthorizationServer,
        oauthProtectedResourceMetadataUrl: server.oauthProtectedResourceMetadataUrl,
    };
}

/** 「AI 參數定義」的問題說明；可以存就回傳 null。空白維持原本行為（放行）。 */
export function parameterSchemaProblem(text: string | undefined): string | null {
    if (!text?.trim()) return null;
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        return "AI 參數定義的格式不對（不是正確的 JSON），檢查括號、引號和逗號";
    }
    return value && typeof value === "object" && !Array.isArray(value)
        ? null
        : "AI 參數定義要整段用 { } 包起來";
}

/** MCP「發現工具」失敗的說明；連不上類的英文錯誤改成白話，其他保留原文。 */
export function explainMcpDiscoverError(message: string): string {
    return /Failed to fetch|fetch failed|NetworkError|Network Error|Load failed|network connection was lost|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|getaddrinfo|工具代理請求失敗/i.test(message)
        ? "連不上這個網址，檢查網址有沒有打錯、服務有沒有開著，或對方不允許從網頁連線"
        : message;
}
