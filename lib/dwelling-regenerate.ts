// 棲所重新生成的純邏輯：先產生、成功後才替換；物品重新整理按 ID（對不上再按名稱）套回原佈局。
import type { DwellingFurnitureItem, DwellingLayout } from "./dwelling-storage";

export type DwellingGenerateResult = { layout: DwellingLayout | null; error?: string };

/**
 * 整間重新生成：先呼叫模型，成功才把舊資料換掉。失敗時舊的房子原封不動。
 * commit 負責把舊資料換成新佈局；沒存成要丟錯。
 */
export async function regenerateDwellingSafely(deps: {
    generate: () => Promise<DwellingGenerateResult>;
    commit: (layout: DwellingLayout) => Promise<void>;
}): Promise<{ ok: true; layout: DwellingLayout } | { ok: false; error: string }> {
    const { layout, error } = await deps.generate();
    if (!layout) return { ok: false, error: error || "生成失敗" };
    await deps.commit(layout);
    return { ok: true, layout };
}

/** 物品清單裡看得懂的列；沒給清單、或給了卻一列都看不懂，回 null（不當成清空） */
export function realItems(items: unknown): DwellingFurnitureItem[] | null {
    if (!Array.isArray(items)) return null;
    const real = items.filter((item): item is DwellingFurnitureItem => Boolean(item) && typeof item === "object");
    return items.length > 0 && real.length === 0 ? null : real;
}

/** 完整生成的房子：拿掉空的房間、家具、物品列；沒有一間像樣的（有名字、有家具）就回 null，不拿來換掉舊的 */
export function realRooms(rooms: unknown[]): DwellingLayout["rooms"] | null {
    const isRow = (row: unknown): row is Record<string, unknown> => Boolean(row) && typeof row === "object";
    const kept = rooms.filter(isRow).map(room => ({
        ...room,
        furniture: (Array.isArray(room.furniture) ? room.furniture : []).filter(isRow).map(f => ({ ...f, items: realItems(f.items) ?? [] })),
    })) as unknown as DwellingLayout["rooms"];
    const named = (value: unknown) => typeof value === "string" && value.trim() !== "";
    const real = kept.filter(room => named(room.name) || room.furniture.length > 0);
    return real.some(room => named(room.name) && room.furniture.some(f => named(f.label))) ? real : null;
}

const normalizeName = (value: unknown): string => String(value ?? "").replace(/\s+/g, "").toLowerCase();

/**
 * 物品重新整理：房間與家具結構沿用舊的，只換物品。
 * 先比房間 ID＋家具 ID，對不上再比房間名稱＋家具名稱；都對不上的家具保留原本物品。
 */
export function mergeDwellingItems(oldLayout: DwellingLayout, newLayout: DwellingLayout): DwellingLayout {
    const byId = new Map<string, DwellingFurnitureItem[]>();
    // 同名的家具照順序一張對一張，已經用編號對上的不再拿來套別張
    const byName = new Map<string, DwellingFurnitureItem[][]>();
    const oldIds = new Set(oldLayout.rooms.flatMap(room => room.furniture.map(f => `${room.id}\u0000${f.id}`)));
    for (const room of newLayout.rooms ?? []) {
        for (const f of Array.isArray(room?.furniture) ? room.furniture : []) {
            // 漏了物品欄的那張桌子照舊
            const items = realItems(f?.items);
            if (!items) continue;
            const idKey = `${room.id}\u0000${f.id}`;
            if (room.id && f.id && oldIds.has(idKey) && !byId.has(idKey)) {
                byId.set(idKey, items);
                continue;
            }
            const nameKey = `${normalizeName(room.name)}\u0000${normalizeName(f.label)}`;
            byName.set(nameKey, [...(byName.get(nameKey) ?? []), items]);
        }
    }
    const merged = structuredClone(oldLayout);
    for (const room of merged.rooms) {
        for (const f of room.furniture) {
            const next = byId.get(`${room.id}\u0000${f.id}`)
                ?? byName.get(`${normalizeName(room.name)}\u0000${normalizeName(f.label)}`)?.shift();
            if (next) {
                // 模型漏給物品 ID 時補上，避開同一張家具已經有的，避免物品詳情的快取鍵撞在一起。
                const used = new Set(next.map(item => item?.id));
                f.items = next.map((item, index) => {
                    if (item && typeof item.id === "string" && item.id.trim()) return item;
                    let n = index + 1;
                    while (used.has(`${f.id}_item_${n}`)) n += 1;
                    used.add(`${f.id}_item_${n}`);
                    return { ...item, id: `${f.id}_item_${n}` };
                });
            }
        }
    }
    return merged;
}
