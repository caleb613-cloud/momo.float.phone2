import test from "node:test";
import assert from "node:assert/strict";
import { newChar, setModel } from "./helpers/memory-kit";
import { kvGet, kvSet } from "../../lib/kv-db";
import * as story from "../../lib/story-storage";
import { currentSummary } from "../../lib/story-continuity";
import * as vn from "../../lib/vn-storage";
import { latestSnapshot, loadParcels, patchParcel, saveParcels, type PackageParcel } from "../../lib/package-storage";
import { DREAM_STORIES_KEY, deleteDreamStory, editDreamStoryTurn, generateDreamStoryTurn, loadDreamStories, newDreamStory, patchDreamStory, saveDreamStory } from "../../lib/dream-story";
import { resolveDreamReadPosition, saveDreamReadPosition } from "../../lib/dream-read-position";
import { mergeDwellingItems } from "../../lib/dwelling-regenerate";

const at = (ms: number) => new Date(1e12 + ms).toISOString();
const line = (sessionId: string, id: string, ms = 0) => ({ sessionId, id, role: "assistant" as const, rawContent: "那一面紅磚牆", storySummary: "紅磚牆", createdAt: at(ms) });
const ids = (rows: Array<{ id: string }>) => rows.map(m => m.id);

test("劇情刪除以下：同一毫秒的前一則留著，別的會話的編號不動任何東西", () => {
    story.replaceStoryMessages("c", [line("c", "c0"), line("c", "c1", 5), line("c", "c2", 5), line("c", "c3", 9)]);
    story.replaceStoryMessages("d", [line("d", "d1")]);
    assert.deepEqual(ids(story.loadStoryMessagesFrom("c", "c2")), ["c2", "c3"]);
    story.deleteStoryMessagesFrom("c", "d1");
    assert.equal(story.loadStoryMessages("c").length, 4);
    story.deleteStoryMessagesFrom("c", "c2");
    assert.deepEqual(ids(story.loadStoryMessages("c")), ["c0", "c1"]);
    assert.deepEqual(ids(story.loadStoryMessages("d")), ["d1"]);
});

test("劇情：改過正文的舊摘要，再改一次不會又算數", () => {
    story.replaceStoryMessages("f", [line("f", "f1")]);
    story.editStoryMessage("f1", "街角有白榕");
    story.editStoryMessage("f1", "街角有白榕。");
    assert.doesNotMatch(currentSummary(story.loadStoryMessages("f")[0]), /紅磚/);
});

test("劇情：刪掉、改掉最後一則，會話記的最後一則跟著換，清單先後不變", () => {
    const { id } = newChar();
    const s = story.createOrGetStorySession(id);
    const read = () => story.loadStorySessions().find(x => x.id === s.id)!;
    const a = story.pushStoryMessage({ sessionId: s.id, role: "user", rawContent: "第一句" });
    const b = story.pushStoryMessage({ sessionId: s.id, role: "user", rawContent: "第二句" });
    const updatedAt = read().updatedAt;
    story.editStoryMessage(b.id, "改過的第二句");
    assert.equal(read().lastMessagePreview, "改過的第二句");
    story.deleteStoryMessage(b.id);
    assert.deepEqual([read().lastMessagePreview, read().lastMessageId], ["第一句", a.id]);
    story.deleteStoryMessage(a.id);
    assert.ok(!read().lastMessagePreview && !read().lastMessageId);
    assert.equal(read().updatedAt, updatedAt);
});

test("漫卷刪除以下：同一毫秒的前一則留著，別的會話的編號不動，重複的只放回一份", () => {
    const row = (sessionId: string, id: string, ms = 0) => ({ sessionId, id, role: "user" as const, rawContent: "x", chapterIndex: 0, createdAt: at(ms) });
    vn.restoreVnMessages([row("v", "v1"), row("v", "v2"), row("v", "v3", 3), row("v", "v3", 3), row("w", "w1")]);
    assert.equal(vn.loadVnMessages("v").length, 3);
    vn.deleteVnMessagesFrom("v", "w1");
    assert.equal(vn.loadVnMessages("v").length, 3);
    vn.deleteVnMessagesFrom("v", "v2");
    assert.deepEqual(ids(vn.loadVnMessages("v")), ["v1"]);
    assert.deepEqual(ids(vn.loadVnMessages("w")), ["w1"]);
});

test("包裹：一筆單號存成數字，其他照常；真的讀不懂的那筆存檔後原樣還在", () => {
    const good = { id: "a", trackingNumber: "A1234567", snapshots: {} };
    const broken = { id: "x", trackingNumber: null };
    kvSet("ai_phone_package_parcels_v1", JSON.stringify({ parcels: [good, { ...good, id: "b", lastMileNumber: 12345678 }, broken, null] }));
    assert.deepEqual(loadParcels().map(p => [p.id, p.lastMileNumber]), [["a", undefined], ["b", "12345678"]]);
    patchParcel("a", p => ({ ...p, nickname: "書" }));
    saveParcels(loadParcels());
    const raw = JSON.parse(kvGet("ai_phone_package_parcels_v1")!).parcels;
    assert.deepEqual(raw.slice(2), [broken, null]);
    assert.equal(raw.length, 4);
    assert.equal(loadParcels()[0].nickname, "書");
});

test("包裹：只剩別的單號的查詢結果，不當成這個單號的", () => {
    const parcel = { id: "a", trackingNumber: "A1", lastMileNumber: "B1", snapshots: { OLD: { status: "delivered" } } } as unknown as PackageParcel;
    assert.equal(latestSnapshot(parcel), null);
    assert.equal(latestSnapshot({ ...parcel, snapshots: { ...parcel.snapshots, B1: { status: "in_transit" } } } as never)?.status, "in_transit");
});

const dream = (characterId = "c1") => ({ ...newDreamStory(characterId, "河邊"), turns: ["甲", "乙"].map(text => ({ role: "char" as const, text, at: 1 })) });
const stored = (id: string) => loadDreamStories().find(s => s.id === id);

test("夢：拿舊的那份改另一段，先改的不會退回去；刪掉的不會回來", () => {
    const d = dream();
    saveDreamStory(d);
    editDreamStoryTurn(d, 0, "新的甲");
    editDreamStoryTurn(d, 1, "新的乙");
    assert.deepEqual(stored(d.id)!.turns.map(t => t.text), ["新的甲", "新的乙"]);
    patchDreamStory(d.id, s => ({ ...s, style: "action" as never }));
    assert.equal(stored(d.id)!.turns[0].text, "新的甲");
    deleteDreamStory(d.id);
    assert.throws(() => editDreamStoryTurn(d, 0, "修改"), /已經刪掉/);
    assert.equal(patchDreamStory(d.id, s => s), null);
    assert.equal(stored(d.id), undefined);
});

test("夢：角色正在寫的時候改了一段，寫完兩邊都在；寫的時候刪掉了就不寫回來", async () => {
    const { id } = newChar();
    const d = dream(id);
    saveDreamStory(d);
    setModel(() => { editDreamStoryTurn(d, 0, "改過的甲"); return "河水往回流，他站在對岸沒有動。"; });
    await generateDreamStoryTurn(d, { kind: "continue" });
    assert.equal(stored(d.id)!.turns.length, 3);
    assert.equal(stored(d.id)!.turns[0].text, "改過的甲");
    const again = stored(d.id)!;
    setModel(() => { deleteDreamStory(d.id); return "他又往前走了一步，水漫過腳踝。"; });
    await assert.rejects(generateDreamStoryTurn(again, { kind: "continue" }), /已經刪掉/);
    assert.equal(stored(d.id), undefined);
});

test("夢：讀不懂的那場原樣留著", () => {
    const odd = { id: "odd", turns: "?" };
    kvSet(DREAM_STORIES_KEY, JSON.stringify([odd]));
    saveDreamStory(dream());
    saveDreamStory(dream());
    const raw = JSON.parse(kvGet(DREAM_STORIES_KEY)!);
    assert.equal(loadDreamStories().length, 2);
    assert.deepEqual(raw.filter((s: { id: string }) => s.id === "odd"), [odd]);
});

test("夢：讀到哪裡，同一時間存滿 60 場也留得住最新那場", () => {
    const now = Date.now;
    try { Date.now = () => 1; for (let i = 0; i <= 60; i++) saveDreamReadPosition(`d${i}`, { turn: 0, ratio: 0.5 }); } finally { Date.now = now; }
    assert.equal(resolveDreamReadPosition("d60", 3).ratio, 0.5);
    assert.equal(resolveDreamReadPosition("d0", 3).ratio, 0);
});

const room = (tables: Array<[string | undefined, Array<Record<string, unknown>>]>) => ({ rooms: [{ id: "r", name: "房間", furniture: tables.map(([id, items]) => ({ id, label: "桌", items })) }] }) as never;
const items = (layout: ReturnType<typeof mergeDwellingItems>) => layout.rooms[0].furniture.map(f => f.items.map(i => i.id));

test("棲所：同名兩張桌子不互相蓋掉；編號對不上才照名字一張對一張", () => {
    const old = () => room([["a", [{ id: "舊a" }]], ["b", [{ id: "舊b" }]]]);
    assert.deepEqual(items(mergeDwellingItems(old(), room([["a", [{ id: "新a" }]]]))), [["新a"], ["舊b"]]);
    assert.deepEqual(items(mergeDwellingItems(old(), room([["b", [{ id: "新b" }]]]))), [["舊a"], ["新b"]]);
    assert.deepEqual(items(mergeDwellingItems(old(), room([["m", [{ id: "1" }]], ["n", [{ id: "2" }]]]))), [["1"], ["2"]]);
    assert.deepEqual(items(mergeDwellingItems(old(), room([["m", [{ id: "1" }]], ["a", [{ id: "2" }]]]))), [["2"], ["1"]]);
});

test("棲所：補上的物品編號避開已經有的", () => {
    const merged = items(mergeDwellingItems(room([["a", []]]), room([["a", [{ id: "a_item_2" }, {}, {}]]])))[0];
    assert.equal(merged[0], "a_item_2");
    assert.equal(new Set(merged).size, 3);
});
