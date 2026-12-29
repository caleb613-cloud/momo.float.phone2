// lib/hot-news.ts — 台灣熱點日報：型別、抓取、快取。
// 內容來自台灣媒體公開 RSS（中央社、自由時報、ETtoday、Google 新聞台灣版），
// 由 app/api/hot-news 在伺服器端合併；客戶端只顯示標題＋摘要＋來源＋連結。

import { cleanFeedSummary, cleanFeedText, httpShapedLink } from "./hot-news-text";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export type HotNewsItem = {
  title: string;
  description: string;
  link: string;
  source: string;
  sourceName: string;
  pubDate: string;
  /** 是否同時出現在 2 個以上來源（多家報導） */
  multiSource: boolean;
};

export type HotNewsDigest = {
  updatedAt: string;
  items: HotNewsItem[];
};

const DIGEST_KEY = "ai_phone_hot_news_digest_v1";

registerKvMigration(DIGEST_KEY);

const FETCH_TIMEOUT_MS = 70_000;

/** 缺欄位、型別不對的那幾則拿掉或補空，不讓一則壞資料弄壞整頁；手機裡舊的一份也順便洗乾淨。 */
export function normalizeDigest(data: unknown): HotNewsDigest | null {
  const raw = data && typeof data === "object" ? data as Record<string, unknown> : null;
  if (!raw || !Array.isArray(raw.items)) return null;
  const text = (value: unknown) => typeof value === "string" ? value : "";
  const items = raw.items.flatMap((entry): HotNewsItem[] => {
    const item = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    const title = cleanFeedText(item.title);
    const link = httpShapedLink(item.link);
    if (!title || !link) return [];
    return [{
      title,
      link,
      description: cleanFeedSummary(item.description, title),
      source: text(item.source),
      sourceName: text(item.sourceName),
      pubDate: text(item.pubDate),
      multiSource: item.multiSource === true,
    }];
  });
  // 同一個連結只留一則：發布時間比較新的那份，位置照第一次出現
  const byLink = new Map<string, HotNewsItem>();
  for (const item of items) {
    const kept = byLink.get(item.link);
    if (!kept || Date.parse(item.pubDate) > Date.parse(kept.pubDate)) byLink.set(item.link, item);
  }
  return { updatedAt: text(raw.updatedAt), items: [...byLink.values()] };
}

export function loadCachedDigest(): HotNewsDigest | null {
  try {
    const raw = kvGet(DIGEST_KEY);
    if (!raw) return null;
    return normalizeDigest(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveCachedDigest(digest: HotNewsDigest): void {
  kvSet(DIGEST_KEY, JSON.stringify(digest));
}

// 更新時間一模一樣時，用送出的先後分新舊
let requestCount = 0;
let savedRequest = 0;

export async function fetchHotNewsDigest(): Promise<HotNewsDigest> {
  const request = ++requestCount;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let res: Response;
  let data: unknown;
  try {
    res = await fetch("/api/hot-news", { method: "GET", signal: controller.signal });
    // 讀內容讀到一半被中止，算連線問題，不是內容不完整
    data = await res.json().catch(err => {
      if ((err as { name?: unknown } | null)?.name === "AbortError") throw err;
      return null;
    });
  } catch {
    throw new Error(controller.signal.aborted ? "等太久沒有回應，再試一次" : "連不上，先看網路再試一次");
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const reason = (data as { error?: unknown } | null)?.error;
    throw new Error(typeof reason === "string" && reason ? reason : `熱點日報讀取失敗（${res.status}），等一下再試`);
  }
  const digest = normalizeDigest(data);
  // 有給新聞、但沒有一則能用：留住上次的
  // 空清單又沒有更新時間，也當成不完整
  if (!digest || (!digest.items.length && ((data as { items: unknown[] }).items.length || Number.isNaN(Date.parse(digest.updatedAt))))) throw new Error("熱點日報回傳的內容不完整，再試一次");
  // 等的時候已經存了更新的一份：不用舊的蓋掉
  const saved = loadCachedDigest();
  if (saved) {
    const newer = Date.parse(saved.updatedAt) - Date.parse(digest.updatedAt);
    if (newer > 0 || (newer === 0 && savedRequest > request)) return saved;
  }
  saveCachedDigest(digest);
  savedRequest = request;
  return digest;
}

/** 「幾分鐘前／幾小時前」，繁體中文。 */
export function hotNewsTimeAgo(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffMin = Math.max(0, Math.floor((nowMs - ts) / 60000));
  if (diffMin < 1) return "剛剛";
  if (diffMin < 60) return `${diffMin} 分鐘前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小時前`;
  return `${Math.floor(diffHour / 24)} 天前`;
}
