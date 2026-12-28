// 棲所：模型回的房子像樣才拿來換；漏的、空的不當成清空。
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { generateDwellingLayout } from "../../lib/dwelling-engine";
import { saveDwellingLayout } from "../../lib/dwelling-storage";

const item = (id: string) => ({ id, name: `書信${id}`, preview: "一張紙" });
const desk = (items: unknown) => ({ id: "desk", label: "書桌", icon: "", position: "center", items });
const room = (items: unknown = [item("d1"), item("d2")]) => ({ id: "room", name: "臥室", description: "有風", furniture: [desk(items)] });
const answer = async (id: string, rooms: unknown, mode: "full" | "items" = "full") => { setModel(() => JSON.stringify({ rooms })); const got = await generateDwellingLayout(id, mode); assert.equal(calls.length, 1); return got; };

test("DH21 只回空殼的房子不收，舊的不會被換掉", async () => {
    const { id } = newChar();
    for (const rooms of [[{}], [null], [{ id: "a", name: "臥室" }], [{ name: "臥室", furniture: [null] }], [{ name: " ", furniture: [desk([])] }]]) {
        const got = await answer(id, rooms);
        assert.equal(got.layout, null, JSON.stringify(rooms)); assert.ok(got.error);
    }
    const good = await answer(id, [room(), { id: "hall", name: "走廊", furniture: [] }, {}]);
    assert.deepEqual(good.layout!.rooms.map(r => r.name), ["臥室", "走廊"], "有一間像樣就收，空殼拿掉");
});

test("DH24 完整生成夾著空的物品：跳過那一件", async () => {
    const { id } = newChar();
    assert.deepEqual((await answer(id, [room([null, item("d1")])])).layout!.rooms[0].furniture[0].items.map(i => i.id), ["d1"]);
});

test("DH05 只更新物品時漏了物品欄：原本兩件都在", async () => {
    const { id } = newChar();
    await saveDwellingLayout(id, { rooms: [room()] } as never);
    const got = await answer(id, [{ id: "room", furniture: [{ id: "desk" }] }], "items");
    assert.deepEqual(got.layout!.rooms[0].furniture[0].items.map(i => i.id), ["d1", "d2"]);
    const next = await answer(id, [{ id: "room", furniture: [{ id: "desk", items: [item("new")] }] }], "items");
    assert.deepEqual(next.layout!.rooms[0].furniture[0].items.map(i => i.id), ["new"]);
});
