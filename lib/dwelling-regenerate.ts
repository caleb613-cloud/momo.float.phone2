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
    // 沒名稱也沒描述的（{}、[]）看不出是什麼東西，不拿來換掉原本的
    const says = (value: unknown) => typeof value === "string" && value.trim() !== "";
    const real = items.filter((item): item is DwellingFurnitureItem => Boolean(item) && typeof item === "object" && !Array.isArray(item) && (says(item.name) || says(item.preview)));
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

/** 編號空白的補上、重複的換掉：先出現的留原編號；prefer 為真的優先保留（原本就是這個編號的那件） */
function fillIds<T extends { id: string }>(rows: T[], base: (row: T, index: number) => string, prefer: (row: T) => boolean = () => false, taken: (id: string) => boolean = () => false): void {
    const own = (row: T) => String(row.id ?? "").trim() ? String(row.id) : "";
    const all = new Set(rows.map(own)), used = new Set<string>(), keep = new Set<T>();
    for (const row of [...rows.filter(prefer), ...rows]) {
        const id = own(row);
        if (keep.has(row) || !id || used.has(id) || (!prefer(row) && taken(id))) continue;
        used.add(id);
        keep.add(row);
        row.id = id;
    }
    rows.forEach((row, index) => {
        if (keep.has(row)) return;
        let n = index + 1;
        while (all.has(`${base(row, index)}_${n}`) || used.has(`${base(row, index)}_${n}`) || taken(`${base(row, index)}_${n}`)) n += 1;
        row.id = `${base(row, index)}_${n}`;
        used.add(row.id);
    });
}

/** 完整生成的房子：房間、同一間的家具、同一間的物品，編號各自不重複，點哪個就是哪個 */
export function fillLayoutIds(rooms: DwellingLayout["rooms"]): void {
    fillIds(rooms, () => "room");
    for (const room of rooms) {
        fillIds(room.furniture, () => `${room.id}_furniture`);
        const table = new Map(room.furniture.flatMap(f => f.items.map((item, index) => [item, { f, index }] as const)));
        fillIds([...table.keys()], item => `${table.get(item)!.f.id}_item`);
    }
}

const normalizeName = (value: unknown): string => String(value ?? "").replace(/\s+/g, "").toLowerCase();

/**
 * 物品重新整理：房間與家具結構沿用舊的，只換物品。
 * 先比房間 ID＋家具 ID，對不上再比房間名稱＋家具名稱；都對不上的家具保留原本物品。
 * 一件都對不上就回原本那份（同一個物件）。explored：這個編號以前探索過，新物品不能拿來用，不然會顯示舊物品的內容。
 */
export function mergeDwellingItems(oldLayout: DwellingLayout, newLayout: DwellingLayout, explored: (roomId: string, itemId: string) => boolean = () => false): DwellingLayout {
    const byId = new Map<string, DwellingFurnitureItem[]>();
    // 同名的家具照順序一張對一張，已經用編號對上的不再拿來套別張
    const byName = new Map<string, DwellingFurnitureItem[][]>();
    const roomIds = new Set(oldLayout.rooms.map(room => room.id));
    // 房間編號對得上的只在那一間裡比名稱，不會跑到同名的別間
    const nameKeyOf = (room: { id: string; name: string }, label: string) => `${roomIds.has(room.id) ? `#${room.id}` : normalizeName(room.name)}\u0000${normalizeName(label)}`;
    const oldIds = new Set(oldLayout.rooms.flatMap(room => room.furniture.map(f => `${room.id}\u0000${f.id}`)));
    for (const room of newLayout.rooms ?? []) {
        for (const f of Array.isArray(room?.furniture) ? room.furniture : []) {
            // 漏了物品欄的那張桌子照舊
            const items = realItems(f?.items);
            if (!items) continue;
            const idKey = `${room.id}\u0000${f.id}`;
            if (room.id && f.id && oldIds.has(idKey)) {
                // 同一張重送一次：照第一次的，不拿去換掉別張
                if (!byId.has(idKey)) byId.set(idKey, items);
                continue;
            }
            const nameKey = nameKeyOf(room, f.label);
            byName.set(nameKey, [...(byName.get(nameKey) ?? []), items]);
        }
    }
    const merged = structuredClone(oldLayout);
    let changed = false;
    for (const room of merged.rooms) {
        /** 換上的新物品，和它放在哪張家具 */
        const fresh = new Map<DwellingFurnitureItem, string>();
        const before = new Set(room.furniture.flatMap(f => (f.items ?? []).map(item => item?.id)));
        for (const f of room.furniture) {
            const next = byId.get(`${room.id}\u0000${f.id}`)
                ?? byName.get(nameKeyOf(room, f.label))?.shift()
                ?? byName.get(`${normalizeName(room.name)}\u0000${normalizeName(f.label)}`)?.shift();
            if (next) {
                changed = true;
                f.items = next.map(item => ({ ...item }));
                for (const item of f.items) fresh.set(item, f.id);
            }
        }
        if (fresh.size === 0) continue;
        // 物品詳情照「房間＋物品編號」存：同一間裡不能撞號。沒更新到的家具照舊，新物品避開它們
        const others = new Set(room.furniture.flatMap(f => (f.items ?? []).filter(item => !fresh.has(item)).map(item => item?.id)));
        fillIds([...fresh.keys()], item => `${fresh.get(item)}_item`, item => before.has(item.id) && !others.has(item.id), id => others.has(id) || explored(room.id, id));
    }
    return changed ? merged : oldLayout;
}
