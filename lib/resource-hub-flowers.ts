// lib/resource-hub-flowers.ts
// 資源集市送花：下載成功自動送一朵，詳情頁也可手動送。
// 計數存在資源倉庫根目錄 _flowers.json（由上傳服務的機器人維護），
// 數量只在「我的貨攤」裡展示給作者本人。
// 去重雙保險：服務端按 IP+資源+天限 1 朵；本機也記錄當天已送過的資源。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { localDateKey } from "./memory-event-time";
import { fetchResourceHubText } from "./resource-hub-client";
import { RESOURCE_HUB_DEFAULT_SOURCE, type ResourceHubSource } from "./resource-hub-types";

const FLOWERS_SENT_KEY = "ai_phone_resource_hub_flowers_sent_v1";
registerKvMigration(FLOWERS_SENT_KEY);

const FLOWERS_FILE = "_flowers.json";

export type FlowerCounts = Record<string, number>;

/** 本機日期（跟著裝置時區換日） */
function today(): string {
    return localDateKey(new Date().getTime());
}

/** 送花記錄分上傳服務記：不同服務的同名資源各算各的 */
function sentKey(endpoint: string, path: string): string {
    return `${endpoint}\n${path}`;
}

function loadSentMap(): Record<string, string> {
    try {
        const parsed = JSON.parse(kvGet(FLOWERS_SENT_KEY) || "{}") as Record<string, string>;
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch { return {}; }
}

/**
 * 今天是否已給該資源送過花（本機記錄）。
 * 沒指定服務時任一服務送過都算；舊版只記路徑的記錄，當天照樣算數。
 */
export function hasSentFlowerToday(path: string, endpoint?: string): boolean {
    const map = loadSentMap();
    const day = today();
    if (map[path] === day) return true;
    if (endpoint !== undefined) return map[sentKey(endpoint, path)] === day;
    return Object.entries(map).some(([key, value]) => value === day && key.slice(key.indexOf("\n") + 1) === path);
}

function recordFlowerSent(endpoint: string, path: string): void {
    const map = loadSentMap();
    const day = today();
    // 只保留今天的記錄，表不會無限膨脹
    const next: Record<string, string> = {};
    for (const [key, value] of Object.entries(map)) {
        if (value === day) next[key] = value;
    }
    next[sentKey(endpoint, path)] = day;
    kvSet(FLOWERS_SENT_KEY, JSON.stringify(next));
}

// 正在送出中的花：同一朵連按（或自動送花碰上手動送花）共用同一次請求
const pendingFlowers = new Map<string, Promise<boolean>>();

/**
 * 送一朵花。返回 true 表示這朵真的送出去了（今天第一次）。
 * 網路失敗靜默返回 false —— 送花永遠不該打斷下載主流程。
 */
export function sendFlower(endpoint: string, path: string): Promise<boolean> {
    if (hasSentFlowerToday(path, endpoint)) return Promise.resolve(false);
    const key = sentKey(endpoint, path);
    let pending = pendingFlowers.get(key);
    if (!pending) {
        pending = postFlower(endpoint, path).finally(() => pendingFlowers.delete(key));
        pendingFlowers.set(key, pending);
    }
    return pending;
}

async function postFlower(endpoint: string, path: string): Promise<boolean> {
    try {
        const res = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "flower", path }),
        });
        const data = await res.json().catch(() => null) as { ok?: boolean; already?: boolean } | null;
        // 要有明確的成功確認才記下來，否則留給使用者重試
        if (!res.ok || !data || data.ok === false || (data.ok !== true && !data.already)) return false;
        recordFlowerSent(endpoint, path);
        return !data.already;
    } catch {
        return false;
    }
}

// 見過的最高花數（本機）：服務端計數只增不減，取 max 可以抹平 CDN 快取的"時光倒流"
//（GitHub API 限流時 CDN 退回按分支名拉，jsDelivr 對分支的快取可滯後數小時，
//  表現為花數忽然變少幾朵，稍後又漲回來——純顯示問題，倉庫賬本是單調遞增的）。
const FLOWERS_SEEN_KEY = "ai_phone_resource_hub_flowers_seen_v1";
registerKvMigration(FLOWERS_SEEN_KEY);
// 按倉庫分開記：{ "owner/repo@branch": { 路徑: 花數 } }
const FLOWERS_SEEN_BY_SOURCE_KEY = "ai_phone_resource_hub_flowers_seen_v2";
registerKvMigration(FLOWERS_SEEN_BY_SOURCE_KEY);

function readObject<T extends object>(key: string): T {
    try {
        const parsed = JSON.parse(kvGet(key) || "{}") as T;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {} as T;
    } catch { return {} as T; }
}

const sourceId = (s: ResourceHubSource) => `${s.owner}/${s.repo}@${s.branch}`;

/** 花數只認非負整數 */
const validCount = (value: unknown) => {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 ? n : 0;
};

function mergeMonotonic(source: ResourceHubSource, fetched: FlowerCounts): FlowerCounts {
    const all = readObject<Record<string, FlowerCounts>>(FLOWERS_SEEN_BY_SOURCE_KEY);
    const id = sourceId(source);
    // 舊版沒分倉庫的記錄只算給預設倉庫
    const legacy = id === sourceId(RESOURCE_HUB_DEFAULT_SOURCE) ? readObject<FlowerCounts>(FLOWERS_SEEN_KEY) : {};
    const seen: FlowerCounts = { ...legacy, ...all[id] };
    const merged: FlowerCounts = { ...seen };
    for (const [path, count] of Object.entries(fetched)) {
        merged[path] = Math.max(validCount(count), validCount(seen[path]));
    }
    kvSet(FLOWERS_SEEN_BY_SOURCE_KEY, JSON.stringify({ ...all, [id]: merged }));
    return merged;
}

/** 讀取全部資源的花數。優先走 raw 源（快取僅數分鐘，比 jsDelivr 的分支快取新鮮得多），
 *  失敗退回映象鏈；再疊加"本機見過的最高值"保證顯示單調。檔案不存在時返回空表。 */
export async function fetchFlowerCounts(source: ResourceHubSource): Promise<FlowerCounts> {
    let fetched: FlowerCounts | null = null;
    try {
        const res = await fetch(
            `https://raw.githubusercontent.com/${source.owner}/${source.repo}/${encodeURIComponent(source.branch)}/${FLOWERS_FILE}`,
            { cache: "no-cache" },
        );
        if (res.ok) {
            const parsed = JSON.parse(await res.text()) as FlowerCounts;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) fetched = parsed;
        }
    } catch { /* raw 不可達（部分地區被牆），走映象鏈 */ }
    if (!fetched) {
        try {
            const parsed = JSON.parse(await fetchResourceHubText(source, FLOWERS_FILE)) as FlowerCounts;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) fetched = parsed;
        } catch { /* 沒有人送過花或網路失敗 */ }
    }
    return mergeMonotonic(source, fetched || {});
}
