// lib/auto-api-pause.ts — 「自動用 API」的全部暫停。各功能要自己送出前看這個；設定不動，恢復就照原本的。
// 單獨一個檔、只靠 kv：每個功能都要讀它，不能反過來把那些功能都載進來。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const AUTO_API_PAUSED_KEY = "float_auto_api_paused_v1";
registerKvMigration(AUTO_API_PAUSED_KEY);

/** 她按過「全部暫停」：不用她按就會呼叫模型的都先別送。她自己按的、回她訊息的、整理記憶不看這個 */
export const isAutoApiPaused = (): boolean => kvGet(AUTO_API_PAUSED_KEY) === "1";

let syncing: Promise<unknown> = Promise.resolve();
export function setAutoApiPaused(paused: boolean): void {
  kvSet(AUTO_API_PAUSED_KEY, paused ? "1" : "0");
  if (typeof window === "undefined") return;
  // 雲端已經掛好的單一起撤；恢復時照現在的設定重新掛。排隊做：連按兩下時，撤單不會跑到重掛後面
  syncing = syncing.then(() => import("./push-bailout-client")).then(mod => mod.refreshScheduledBailouts()).catch(() => undefined);
}
