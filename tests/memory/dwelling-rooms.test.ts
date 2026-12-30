// 棲所：模型回的房子像樣才拿來換；漏的、空的不當成清空。
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import { pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { generateDwellingLayout, generateItemHtml } from "../../lib/dwelling-engine";
import * as image from "../../lib/dwelling-image";
import { readDwellingLayoutCache, saveDwellingImageEnabled, saveDwellingLayout } from "../../lib/dwelling-storage";
import { kvGet, kvSet } from "../../lib/kv-db";
import { REAL_WORLD_KEY } from "../../lib/real-world/types";
import { loadMemoryConfig, saveMemoryConfig } from "../../lib/memory-storage";
import * as settings from "../../lib/settings-storage";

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
    // 只有這張、又漏了物品：等於什麼都沒換，說一聲
    assert.equal(got.layout, null); assert.match(got.error ?? "", /房間照舊/);
    assert.deepEqual(readDwellingLayoutCache(id)!.layout.rooms[0].furniture[0].items.map(i => i.id), ["d1", "d2"]);
    const next = await answer(id, [{ id: "room", furniture: [{ id: "desk", items: [item("new")] }] }], "items");
    assert.deepEqual(next.layout!.rooms[0].furniture[0].items.map(i => i.id), ["new"]);
});

const hers = "這是我寄給你的藍色圍巾";
test("DH11、DH12 等模型的時候把他刪掉：房間和探索內容都不交出去", async () => {
    const { id } = newChar(), rooms = JSON.stringify({ rooms: [room()] });
    setModel(() => { saveCharacters([createCharacter({ name: "林澄", persona: "", avatar: null, tags: [] } as never)]); return rooms; });
    const got = await generateDwellingLayout(id); assert.equal(got.layout, null); assert.match(got.error ?? "", /刪掉/); assert.equal(calls.length, 1);
    const next = newChar().id;
    setModel(() => { saveCharacters([createCharacter({ name: "林澄", persona: "", avatar: null, tags: [] } as never)]); return "船票上的字。"; });
    assert.equal((await generateItemHtml(next, "書房", "桌", "船票", "一張紙")).html, null); assert.equal(calls.length, 1);
});

test("DH13、DH14 還在準備時收回那句、關掉私聊來源：送出去的沒有；沒收回的照送", async () => {
    const explore = (id: string) => generateItemHtml(id, "書房", "桌", "信", "一張紙");
    const say = (sid: string) => pushChatMessage({ sessionId: sid, role: "user", content: hers } as never);
    setModel(() => "紙上的字。");
    const keep = newChar(); say(keep.sid); await explore(keep.id); assert.ok(calls[0].includes(hers));
    const back = newChar(), line = say(back.sid), going = explore(back.id); assert.equal(calls.length, 1);
    retractChatMessage(line.id); await going; assert.equal(calls.length, 2); assert.ok(!calls[1].includes(hers));
    const off = newChar(); say(off.sid); const later = explore(off.id), config = loadMemoryConfig();
    saveMemoryConfig({ ...config, shortTermAllowedSources: { ...config.shortTermAllowedSources, chat: false } });
    await later; saveMemoryConfig(config); assert.equal(calls.length, 3); assert.ok(!calls[2].includes(hers));
});

test("DH32 還在想就停在長度上限：草稿不拿來蓋房子；想完才寫的照收", async () => {
    const { id } = newChar(), rooms = JSON.stringify({ rooms: [room()] });
    for (const tag of ["think", "thinking", "reasoning"]) { setModel(() => ({ truncated: "<" + tag + ">先擺成這樣\n" + rooms })); assert.equal((await generateDwellingLayout(id)).layout, null, tag); }
    setModel(() => ({ truncated: "<think>想好了</think>\n" + rooms })); assert.ok((await generateDwellingLayout(id)).layout);
    setModel(() => "<think>想好了\n" + rooms); assert.ok((await generateDwellingLayout(id)).layout, "正常寫完、只是漏了收尾的照舊收");
});

test("DH42、DH43 沒開生圖時試過一次：不會卡在生成中，開了以後同一間再試真的會送", async () => {
    const { id } = newChar();
    const set = (enabled: boolean) => settings.saveImageGenerationSettings({ ...settings.DEFAULT_IMAGE_GENERATION_SETTINGS, enabled, apiKey: "k", model: "m", baseUrl: "http://image.test/v1", requestMode: "direct" } as never);
    saveDwellingImageEnabled(true); set(false);
    assert.equal((await image.generateDwellingRoomImage(id, room() as never)).error, "生圖未開啟");
    assert.equal(image.isDwellingRoomImageGenerating(id, "room"), false);
    set(true); let sent = 0; const before = globalThis.fetch;
    globalThis.fetch = (async () => { sent++; throw new Error("離線"); }) as never;
    try { await Promise.all([image.generateDwellingRoomImage(id, room() as never), image.generateDwellingRoomImage(id, room() as never)]); } finally { globalThis.fetch = before; }
    assert.equal(sent, 1, "同時按兩下只送一次");
    globalThis.fetch = ((_: unknown, init: RequestInit) => new Promise((_done, fail) => init.signal?.addEventListener("abort", () => fail(new Error("停"))))) as never;
    try { const going = image.generateDwellingRoomImage(id, room() as never); image.cancelDwellingRoomImage(id, "room"); assert.equal((await going).error, image.DWELLING_IMAGE_CANCELED_ERROR, "一按就停也停得下來"); } finally { globalThis.fetch = before; }
});

test("DH06 更新物品一件都對不上：說沒換成，不當成功", async () => {
    const { id } = newChar(); await saveDwellingLayout(id, { rooms: [room()] } as never);
    const got = await answer(id, [{ id: "else", name: "陽台", furniture: [desk([item("x")])] }], "items");
    assert.equal(got.layout, null); assert.match(got.error ?? "", /房間照舊/);
});

test("DH23、DH25、DH26 完整生成：房間、家具、物品編號重複或空白的補好，沒問題的不動", async () => {
    const { id } = newChar(), twin = { ...room([{ ...item("d1"), id: " " }, item("d1")]) }; twin.furniture.push({ ...desk([item("d1")]), label: "櫃子" });
    const rooms = (await answer(id, [room(), twin])).layout!.rooms;
    assert.equal(rooms[0].id, "room"); assert.equal(new Set(rooms.map(r => r.id)).size, 2);
    for (const r of rooms) { const ids = [r.furniture.map(f => f.id), r.furniture.flatMap(f => f.items.map(i => i.id))]; for (const list of ids) { assert.equal(new Set(list).size, list.length); assert.ok(list.every(x => x.trim())); } }
    assert.deepEqual(rooms[0].furniture[0].items.map(i => i.id), ["d1", "d2"]);
});

test("DH15 附上的房屋更新時間照她設的時區", async () => {
    const { id } = newChar(), before = kvGet(REAL_WORLD_KEY);
    await saveDwellingLayout(id, { rooms: [room()] } as never); readDwellingLayoutCache(id)!.updatedAt = "2024-02-29T16:01:00.000Z";
    kvSet(REAL_WORLD_KEY, JSON.stringify({ user: { timeZone: "America/New_York" } }));
    try { await answer(id, [room()], "items"); } finally { kvSet(REAL_WORLD_KEY, before ?? "{}"); }
    assert.match(calls[0], /房屋佈局 2024-02-29 11:01/);
});

test("DH33、DH34、DH36～DH38 停在上限時裡面還沒關完、或打開是空白的：不算探索過；收完整的照收", async () => {
    const { id } = newChar(), explore = async (raw: unknown) => { setModel(() => raw as never); return (await generateItemHtml(id, "書房", "桌", "信", "一張紙")).html; };
    for (const text of ["<div><div>內層</div>外層未完", "<article>第一頁</article><article>第二頁未完"]) assert.equal(await explore({ truncated: text }), null, text);
    for (const text of ["<style>p{color:red}</style>", "<!-- 還沒收到正文 -->", "<html><body></body></html>"]) assert.equal(await explore(text), null, text);
    assert.ok(await explore({ truncated: "<div><p>寫完了</p></div>" }));
    assert.ok(await explore("<div><div>少收一個，但沒停在上限</div>"), "以前看得到的不變成沒探索");
    assert.ok(await explore("<html><body><div class=\"moon\"></div></body></html>"));
});

test("DH44 房間圖不帶角色的長相", async () => {
    const { id } = newChar(), before = globalThis.fetch; let prompt = "";
    settings.saveImageGenerationSettings({ ...settings.DEFAULT_IMAGE_GENERATION_SETTINGS, enabled: true, apiKey: "k", model: "m", baseUrl: "http://image.test/v1", requestMode: "direct", characterReferences: { [id]: { enabled: true, featurePrompt: "紫色雙馬尾" } } } as never);
    saveDwellingImageEnabled(true);
    globalThis.fetch = (async (_: unknown, init: RequestInit) => { prompt = String(init.body); throw new Error("離線"); }) as never;
    try { await image.generateDwellingRoomImage(id, room() as never); } finally { globalThis.fetch = before; }
    assert.match(prompt, /臥室/); assert.doesNotMatch(prompt, /雙馬尾/);
});
