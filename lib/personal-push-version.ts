// 雲端推送是不是最新版：比對 Float 現在帶的部署包（version.json）和她那邊閘道器回報的標記。
// 只比對、提醒，不部署、不碰 Access Token，也不呼叫模型。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { isPersonalPushCloudActive, loadPersonalPushCloudState, personalPushFetch } from "./personal-push-cloud";
import { hasAccountPushSubscription } from "./push-client";

const CHECK_KEY = "personal_push_version_check_v1";
const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 8_000;

registerKvMigration(CHECK_KEY);

type CheckRecord = {
    /** 哪個 Supabase 專案查的；換專案就不算數 */
    url: string;
    checkedAt: number;
    /** 確定比較舊時，Float 這邊的版本；空的＝沒有查到較舊 */
    outdated: string;
    /** 已經提醒過的版本 */
    reminded: string;
};

function loadRecord(): CheckRecord | null {
    try {
        const parsed = JSON.parse(kvGet(CHECK_KEY) || "null") as Partial<CheckRecord> | null;
        if (!parsed || parsed.url !== loadPersonalPushCloudState()?.url) return null;
        return {
            url: parsed.url ?? "",
            checkedAt: Number(parsed.checkedAt) || 0,
            outdated: typeof parsed.outdated === "string" ? parsed.outdated : "",
            reminded: typeof parsed.reminded === "string" ? parsed.reminded : "",
        };
    } catch {
        return null;
    }
}

/** forUrl：查的是哪個專案；回來時已經換了專案就不寫 */
function saveRecord(patch: Partial<CheckRecord>, forUrl?: string): void {
    const url = loadPersonalPushCloudState()?.url;
    if (!url || (forUrl && forUrl !== url)) return;
    kvSet(CHECK_KEY, JSON.stringify({ checkedAt: 0, outdated: "", reminded: "", ...loadRecord(), ...patch, url }));
}

async function fetchJson(run: (signal: AbortSignal) => Promise<Response>): Promise<Record<string, unknown> | null> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    try {
        const response = await run(abort.signal);
        if (!response.ok) return null;
        const data = await response.json() as unknown;
        return data && typeof data === "object" ? data as Record<string, unknown> : null;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/** 查一次。連不上、逾時、回錯誤都是 "unknown"，不當成舊版。 */
export async function comparePushCloudVersion(): Promise<{ result: "latest" | "outdated" | "unknown"; latest: string }> {
    const [bundle, health] = await Promise.all([
        fetchJson(signal => fetch("/ai-phone-push/version.json", { cache: "no-store", signal })),
        fetchJson(signal => personalPushFetch("health", { signal })),
    ]);
    const latest = typeof bundle?.version === "string" ? bundle.version : "";
    if (!latest || health?.ok !== true) return { result: "unknown", latest };
    // 舊函式不會回報 bundleVersion：連得上、卻沒有標記，就是舊版
    return { result: health.bundleVersion === latest ? "latest" : "outdated", latest };
}

let running: Promise<boolean> | null = null;
/** 部署完就換一號：部署前開始查的那次不算 */
let deployTurn = 0;

/** 同時叫兩次只查一次 */
export function checkPushCloudVersionDaily(now = Date.now()): Promise<boolean> {
    return running ??= checkOnce(now).finally(() => { running = null; });
}

/** 打開 App 時在背景查，一天最多一次；沒部署或沒開離線推送的人不查。回傳要不要提醒。 */
async function checkOnce(now: number): Promise<boolean> {
    if (!isPersonalPushCloudActive()) return false;
    const last = loadRecord();
    if (last && now >= last.checkedAt && now - last.checkedAt < CHECK_EVERY_MS) return shouldRemindPushCloud();
    if (!await hasAccountPushSubscription().catch(() => false)) return false;
    const url = loadPersonalPushCloudState()?.url, turn = deployTurn;
    saveRecord({ checkedAt: now });
    const { result, latest } = await comparePushCloudVersion();
    if (result !== "unknown" && turn === deployTurn) saveRecord({ outdated: result === "outdated" ? latest : "" }, url);
    return shouldRemindPushCloud();
}

/** 「雲服務部署」那頁的「有新版」標籤 */
export function isPushCloudOutdated(): boolean {
    return isPersonalPushCloudActive() && Boolean(loadRecord()?.outdated);
}

function shouldRemindPushCloud(): boolean {
    const record = loadRecord();
    return Boolean(isPersonalPushCloudActive() && record?.outdated && record.outdated !== record.reminded);
}

/** 提醒過就記下來，同一版不再跳 */
export function markPushCloudReminded(): void {
    saveRecord({ reminded: loadRecord()?.outdated ?? "" });
}

/** 剛部署完：部署的就是現在這一包，標籤和提醒都收掉 */
export function clearPushCloudOutdated(): void {
    deployTurn += 1;
    saveRecord({ outdated: "" });
}
