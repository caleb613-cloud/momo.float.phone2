// lib/market-sync.ts — 應用市場上次同步成功的清單：只留在這次開著的期間，重開市場先看到上次的，不把「還不知道」寫成零個。
import type { CustomAppMarketItem } from "./custom-app-market-types";

export type MarketSync = { publicApps: CustomAppMarketItem[]; ownApps: CustomAppMarketItem[]; at: number };
let last: MarketSync | null = null;
export const lastMarketSync = () => last;
export function rememberMarketSync(publicApps: CustomAppMarketItem[], ownApps: CustomAppMarketItem[], at = Date.now()): MarketSync {
  last = { publicApps, ownApps, at };
  return last;
}

const clock = (at: number, now: number) => {
  const d = new Date(at);
  const time = d.toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.getMonth() + 1}/${d.getDate()} ${time}`;
};

/** 標題旁那句；count 是確定同步過才能說的數量 */
export function marketStatusText(state: { refreshing: boolean; failed: boolean; syncedAt: number | null; count: string }, now = Date.now()): string {
  if (state.refreshing) return "同步中…";
  if (state.syncedAt === null) return state.failed ? "市場未同步" : "同步中…";
  return state.failed ? `上次同步 ${clock(state.syncedAt, now)}` : state.count;
}

/** 清單是空的時候寫什麼；retry：同步沒成功，給重試 */
export function marketEmptyText(state: { busy: boolean; error: string; syncedAt: number | null; query: string }): { text: string; retry: boolean } {
  if (state.busy || (state.syncedAt === null && !state.error)) return { text: "正在載入…", retry: false };
  if (state.syncedAt === null) return { text: `還沒拿到應用清單。${state.error}`, retry: true };
  if (state.query.trim()) return { text: "暫時沒有找到匹配的應用", retry: false };
  return state.error ? { text: "上次同步時還沒有上架的應用", retry: true } : { text: "還沒有上架的應用，來發布第一個吧", retry: false };
}
