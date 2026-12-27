// lib/dismissed-undo.ts — 「復原刪除」那一列按叉收起了哪一次：重進、重開都不再出現，之後又刪了新的才會再出現。
// 只記編號，不動備份本身；這是這台裝置的偏好，不進備份。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const DISMISSED_UNDO_KEY = "float_undo_dismissed_v1";
registerKvMigration(DISMISSED_UNDO_KEY);

function readAll(): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(kvGet(DISMISSED_UNDO_KEY) || "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, string> : {};
  } catch { return {}; }
}

/** place：世界書是 worldbook，記憶庫是 memory:角色 */
export const dismissedUndo = (place: string): string | null => readAll()[place] ?? null;
export function dismissUndo(place: string, recordId: string): void {
  kvSet(DISMISSED_UNDO_KEY, JSON.stringify({ ...readAll(), [place]: recordId }));
}
