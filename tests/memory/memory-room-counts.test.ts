// 房間卡片上的條數：加起來要等於全部，跟點進去看到的一致
import test from "node:test";
import assert from "node:assert/strict";
import { countByRoom } from "../../components/memory/memory-room-grid";
import { MEMORY_ROOMS, roomOf } from "../../lib/memory-rooms";
import type { MemoryEntry } from "../../lib/memory-types";

const entry = (id: string, more: Partial<MemoryEntry> = {}): MemoryEntry => ({ id, characterId: "c", type: "long_term", content: id, createdAt: new Date().toISOString(), importance: 3, ...more } as MemoryEntry);

test("每條記憶剛好算在一間，七間加起來等於總數", () => {
    const entries = [entry("a"), entry("b", { category: "preference" } as Partial<MemoryEntry>), entry("c", { createdAt: "2020-01-01T00:00:00.000Z" }), ...MEMORY_ROOMS.map(room => entry(room.id, { metadata: { room: room.id } } as Partial<MemoryEntry>))];
    const counts = countByRoom(entries);
    assert.equal(Object.values(counts).reduce((sum, n) => sum + n, 0), entries.length);
    for (const room of MEMORY_ROOMS) assert.equal(counts[room.id], entries.filter(item => roomOf(item) === room.id).length);
});
