// 資料管理「動態圖片備份範圍」：記住上次選的值；沒存過或讀不懂就是「全部」。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

const RANGE_KEY = "float_dynamic_image_range_v1";
registerKvMigration(RANGE_KEY);

export type DynamicImageRange = "all" | "7d" | "3d";

export function loadDynamicImageRange(): DynamicImageRange {
    const raw = kvGet(RANGE_KEY);
    return raw === "7d" || raw === "3d" ? raw : "all";
}

export function saveDynamicImageRange(range: DynamicImageRange): void {
    kvSet(RANGE_KEY, range);
}

export function dynamicImageDaysFor(range: DynamicImageRange, excludeMedia: boolean): 3 | 7 | undefined {
    if (excludeMedia) return undefined;
    return range === "3d" ? 3 : range === "7d" ? 7 : undefined;
}
