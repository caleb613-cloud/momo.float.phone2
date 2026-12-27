// LINE 中繼的身份確認：手機帶來的 token 要對得上這個部署的 Bot，才能收發和改設定。
// 1. Vercel 有放 LINE_CHANNEL_ACCESS_TOKEN：必須一致。
// 2. 沒放：問 LINE 這個 token 是哪個 Bot，再跟驗過簽名的 webhook 記下的 Bot 比。
//    還沒記過就請 LINE 發一次測試 webhook（簽名對了才會記下來），不用使用者動手。
// 認不出來一律拒絕。

import { createHash, timingSafeEqual } from "node:crypto";
import { supabaseRestFetch } from "./supabase-rest";

const LINE_API = "https://api.line.me";
/** line_bot_config 裡記 Bot 自己 userId 的那一列（擁有者設定是 'default' 那列） */
const BOT_ROW_ID = "bot";
const BOT_ID_RE = /^U[0-9a-f]{32}$/;
const KNOWN_MS = 10 * 60_000;
const REJECTED_MS = 30_000;
/** LINE 測試 webhook 一小時限 60 次 */
const PROBE_MS = 5 * 60_000;
const CACHE_MAX = 50;

export type LineRelayAuth =
    | { ok: true; token: string }
    | { ok: false; status: number; error: string; message: string };

const deny = (status: number, error: string, message: string): LineRelayAuth => ({ ok: false, status, error, message });
const TOKEN_MISMATCH = () => deny(401, "line_token_mismatch", "手機填的 token 跟這個部署的 LINE Bot 對不上，請重新貼上同一個 channel 的 token。");
const BOT_UNKNOWN = () => deny(403, "line_bot_unknown", "還認不出這是哪個 LINE Bot。到 LINE Developers 的 Messaging API 分頁，在 Webhook URL 按一次 Verify；或把 token 放進 Vercel 環境變數 LINE_CHANNEL_ACCESS_TOKEN 再重新部署。");
const VERIFY_DOWN = () => deny(503, "line_verify_unavailable", "暫時沒辦法跟 LINE 確認 Bot，稍後會再試。");

const digest = (text: string) => createHash("sha256").update(text).digest();
const sameToken = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

/** token 的雜湊 → 認過的 Bot；不留 token 本身。null＝LINE 說這個 token 無效 */
const identities = new Map<string, { botId: string | null; untilMs: number }>();
const probes = new Map<string, number>();
let rememberedBot = "";

function remember<T>(map: Map<string, T>, key: string, value: T): void {
    map.delete(key);
    map.set(key, value);
    if (map.size > CACHE_MAX) map.delete(map.keys().next().value as string);
}

/** 驗過簽名的 webhook 才能呼叫：記下這個部署是哪個 Bot。 */
export async function rememberLineBot(destination: string | undefined): Promise<void> {
    if (!destination || !BOT_ID_RE.test(destination) || destination === rememberedBot) return;
    try {
        const res = await supabaseRestFetch("line_bot_config?on_conflict=id", {
            method: "POST",
            headers: { Prefer: "resolution=merge-duplicates" },
            body: JSON.stringify({ id: BOT_ROW_ID, owner_user_id: destination }),
        });
        if (res.ok) rememberedBot = destination;
    } catch { /* 下一次 webhook 再記 */ }
}

async function loadRememberedBot(): Promise<string | null> {
    const res = await supabaseRestFetch<{ owner_user_id?: unknown }[]>(`line_bot_config?select=owner_user_id&id=eq.${BOT_ROW_ID}`);
    if (!res.ok || !Array.isArray(res.data)) throw new Error("line_store_error");
    const id = res.data[0]?.owner_user_id;
    return typeof id === "string" && BOT_ID_RE.test(id) ? id : null;
}

/** LINE 說這個 token 是哪個 Bot；無效回 null，問不到就丟錯。 */
async function askLineBotId(token: string, key: string): Promise<string | null> {
    const cached = identities.get(key);
    if (cached && cached.untilMs > Date.now()) return cached.botId;
    const res = await fetch(`${LINE_API}/v2/bot/info`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
    }).catch((err: unknown) => {
        // LINE 一時問不到：剛剛才確認過的照用，回覆不要因此斷掉
        if (cached?.botId) return null;
        throw err;
    });
    if (!res) return cached?.botId ?? null;
    if (!res.ok && res.status !== 400 && res.status !== 401 && res.status !== 403) throw new Error(`line_${res.status}`);
    const data = res.ok ? await res.json() as { userId?: unknown } : null;
    const botId = typeof data?.userId === "string" && BOT_ID_RE.test(data.userId) ? data.userId : null;
    remember(identities, key, { botId, untilMs: Date.now() + (botId ? KNOWN_MS : REJECTED_MS) });
    return botId;
}

/** 請 LINE 對已設定的網址發一次測試 webhook。別的 Bot 簽名不會過，所以記不進來。 */
async function probeWebhook(token: string, key: string): Promise<boolean> {
    if ((probes.get(key) ?? 0) > Date.now() - PROBE_MS) return false;
    remember(probes, key, Date.now());
    const res = await fetch(`${LINE_API}/v2/bot/channel/webhook/test`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(12_000),
    }).catch(() => null);
    return !!res?.ok;
}

export async function authorizeLineRelay(provided: unknown, envToken: string, hasStore: boolean): Promise<LineRelayAuth> {
    const token = typeof provided === "string" ? provided.trim() : "";
    if (!token) return deny(401, "line_token_missing", "沒有帶 LINE 的 channel access token，請在設定裡補上。");
    const expected = envToken.trim();
    if (expected) return sameToken(token, expected) ? { ok: true, token } : TOKEN_MISMATCH();
    if (!hasStore) return deny(503, "line_queue_unavailable", "伺服器還沒接上 Supabase，LINE 訊息沒有地方排隊。");

    const key = digest(token).toString("hex");
    try {
        const botId = await askLineBotId(token, key);
        if (!botId) return TOKEN_MISMATCH();
        let known = await loadRememberedBot();
        if (known !== botId && await probeWebhook(token, key)) known = await loadRememberedBot();
        if (known === botId) return { ok: true, token };
        return known ? TOKEN_MISMATCH() : BOT_UNKNOWN();
    } catch {
        return VERIFY_DOWN();
    }
}

/** 測試用：清掉記住的結果 */
export function resetLineRelayAuthCache(): void {
    identities.clear();
    probes.clear();
    rememberedBot = "";
}
