// 生成配角、角色世界：刪掉的人不送出不建檔、跨世界的互動看不到、半張角色卡不收、關係不重複也不弄丟（假模型）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { cleanupDeletedCharacter } from "../../lib/character-delete";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import * as worlds from "../../lib/character-world-storage";
import { isCharacterGoneError, markCharacterDeleting, unmarkCharacterDeleting } from "../../lib/gone";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";
import * as moments from "../../lib/moments-storage";
import type { MomentComment, MomentPost } from "../../lib/moments-types";
import { findNpcNameClashes, generateNamedSupportingCharacter, generateSupportingCharacters, materializeSupportingCharacter } from "../../lib/npc-generator";

const WORLDS = "ai_phone_character_worlds_v1", CHARS = "ai_phone_characters_v1";
const card = (name: string) => `[配角][名字]${name}[/名字][人設]是老同學[/人設][性格]開朗[/性格][簡介]愛跑步[/簡介][關係]朋友[/關係][反向關係]朋友[/反向關係][/配角]`;
const npc = (name: string) => ({ name, persona: "是老同學", personality: "開朗", briefPersona: "愛跑步", relationLabel: "同學", reverseRelationLabel: "朋友" });
/** 甲乙同一個世界，丙在別的世界 */
function world() {
    const { id: a } = newChar();
    const b = `${a}b`, c = `${a}c`;
    const make = (id: string, name: string) => ({ ...createCharacter({ name, persona: `${name}的設定`, avatar: null }), id });
    saveCharacters([make(a, "甲"), make(b, "乙"), make(c, "丙")]);
    worlds.saveCharacterWorldGroups([
        { id: "w", name: "校園", description: "", memberIds: [a, b], relations: [], createdAt: "", updatedAt: "" },
        { id: "far", name: "外地", description: "", memberIds: [c], relations: [], createdAt: "", updatedAt: "" },
    ]);
    return { a, b, c };
}
const remove = (id: string) => saveCharacters(loadCharacters().filter(c => c.id !== id));
const names = () => loadCharacters().map(c => c.name);
const relation = (id: string, from: string, to: string, label: string) => ({ id, fromCharacterId: from, toCharacterId: to, label });

test("讀記憶的時候主角被刪：不送給模型", async () => {
    const { a } = world();
    setModel(() => card("小滿"));
    const run = generateSupportingCharacters(a, "", 1);
    remove(a);
    await assert.rejects(run, isCharacterGoneError);
    assert.equal(calls.length, 0);
});

test("正在刪、名單還沒拿掉：一樣不送出、不建檔；沒刪成就照常", async () => {
    const { a } = world();
    setModel(() => card("小滿"));
    markCharacterDeleting(a);
    await assert.rejects(generateSupportingCharacters(a, "", 1), isCharacterGoneError);
    assert.throws(() => materializeSupportingCharacter(npc("小滿"), a), /已經刪掉了/);
    assert.equal(calls.length, 0);
    unmarkCharacterDeleting(a);
    assert.equal((await generateSupportingCharacters(a, "", 1))[0].name, "小滿");
});

test("等模型的時候主角被刪：結果不交出去；預覽時才被刪，建檔會說明，什麼都不寫", async () => {
    const { a } = world();
    setModel(() => { remove(a); return card("小滿"); });
    await assert.rejects(generateSupportingCharacters(a, "", 1), /已經刪掉了/);
    const before = kvGet(CHARS), groups = kvGet(WORLDS);
    assert.throws(() => materializeSupportingCharacter(npc("小滿"), a), isCharacterGoneError);
    assert.equal(kvGet(CHARS), before);
    assert.equal(kvGet(WORLDS), groups);
});

test("平常生成再建立：問一次模型，同世界、兩個方向的關係都有，名字去掉頭尾空白", async () => {
    const { a } = world();
    setModel(() => card("小滿"));
    const [result] = await generateSupportingCharacters(a, "損友", 1);
    assert.equal(calls.length, 1);
    const made = materializeSupportingCharacter({ ...result, name: " 小 滿　" }, a);
    assert.equal(made.name, "小 滿");
    assert.equal(names().at(-1), "小 滿");
    const group = worlds.getCharacterWorldGroup(a)!;
    assert.ok(group.memberIds.includes(made.id));
    assert.deepEqual(group.relations.map(r => [r.fromCharacterId, r.toCharacterId, r.label]), [[made.id, a, "朋友"], [a, made.id, "朋友"]]);
});

const post = (authorType: "user" | "character", authorId: string, visibility: string[]) => ({ id: "p", authorType, authorId, content: "在海邊", visibility, likes: [], createdAt: new Date().toISOString() }) as unknown as MomentPost;
const said = (authorType: "user" | "character" | "npc", authorId: string, content: string, over: Partial<MomentComment> = {}) => ({ id: content, postId: "p", authorType, authorId, content, createdAt: "", ...over }) as MomentComment;

test("回覆要作者和被回覆的人都看得見；同世界的、她的留言和回覆照舊", () => {
    const { a, b, c } = world();
    const p = post("character", a, [a, b]);
    const to = (id: string) => ({ replyToAuthorType: "character", replyToAuthorId: id }) as const;
    const her = { replyToAuthorType: "user", replyToAuthorId: "user" } as const;
    const list = [
        said("character", c, "外地留言"), said("character", c, "外地回甲", to(a)), said("character", c, "外地回她", her), said("character", b, "回外地", to(c)), said("user", "user", "她回外地", to(c)),
        said("character", b, "乙留言"), said("character", b, "乙回甲", to(a)), said("character", a, "甲回乙", to(b)), said("character", b, "乙回她", her),
        said("user", "user", "她留言"), said("user", "user", "她回甲", to(a)), said("npc", "路人", "路人留言"), said("npc", "路人", "路人回甲", to(a)),
    ];
    const seen = ["乙留言", "乙回甲", "甲回乙", "乙回她", "她留言", "她回甲", "路人留言", "路人回甲"];
    for (const viewer of [a, b]) assert.deepEqual(worlds.getVisibleMomentCommentsForCharacter(p, viewer, list).map(x => x.content), seen);
    // 她發的文，兩個世界的人都看得到這則：各自只看得到自己世界的
    const hers = post("user", "user", [a, c]);
    assert.deepEqual(worlds.getVisibleMomentCommentsForCharacter(hers, c, list).map(x => x.content), ["外地留言", "外地回她", "她回外地", "她留言", "路人留言"]);
});

test("給配角看的朋友圈：別的世界的留言和讚不帶，同世界的、她的、路人的照舊", async () => {
    const { a, b, c } = world();
    const like = (authorType: string, authorId: string, authorName?: string) => ({ authorType, authorId, authorName, createdAt: "" });
    moments.saveMomentPosts([{ ...post("character", a, [a, b]), likes: [like("character", c), like("character", b), like("user", "user"), like("npc", "n", "小明")] } as MomentPost]);
    for (let i = 0; i < 6; i += 1) moments.addMomentComment({ postId: "p", authorType: "character", authorId: c, content: `外地的話${i}` });
    moments.addMomentComment({ postId: "p", authorType: "character", authorId: b, content: "同校的話" });
    moments.addMomentComment({ postId: "p", authorType: "user", authorId: "user", content: "她的話" });
    moments.addMomentComment({ postId: "p", authorType: "npc", authorId: "n", authorName: "小明", content: "路人的話" });
    setModel(() => card("小滿"));
    await generateSupportingCharacters(a, "", 1);
    moments.saveMomentPosts([]);
    assert.doesNotMatch(calls[0], /外地的話|丙/);
    assert.match(calls[0], /點贊：乙、使用者、小明/);
    for (const line of ["乙 評論：同校的話", "使用者 評論：她的話", "小明 評論：路人的話"]) assert.ok(calls[0].includes(line), line);
    assert.match(calls[0], /不得與已有角色重名或定位重複/);
});

test("寫到一半停了：人設沒寫完的不收，欄位先後不一樣也一樣", async () => {
    const { a } = world();
    for (const half of ["[配角][名字]小滿[/名字][性格]開朗[/性格][人設]是", "[配角][簡介]跑步[/簡介][關係]朋友[/關係][名字]小滿[/名字][人設]是", "[名字]小滿[/名字][人設]是"]) {
        setModel(() => ({ truncated: half }));
        await assert.rejects(generateSupportingCharacters(a, "", 1), /截斷/, half);
    }
    setModel(() => ({ truncated: `${card("小滿")}[配角][名字]阿澈[/名字][性格]冷靜[/性格][人設]半` }));
    assert.deepEqual((await generateSupportingCharacters(a, "", 2)).map(r => r.name), ["小滿"]);
});

test("人設寫完的都收：停在後面的欄位、漏寫收尾、每一種欄位順序", async () => {
    const { a } = world();
    const one = async (reply: Parameters<typeof setModel>[0]) => { setModel(reply); return (await generateSupportingCharacters(a, "", 1))[0]; };
    for (const cut of ["[配角][名字]小滿[/名字][人設]是老同學[/人設][性格]開", "[配角][名字]小滿[/名字][人設]是老同學\n[性格]開", "[配角][名字]小滿[/名字][性格]開朗[/性格][人設]是老同學[/配角][配角][名字]阿"])
        assert.deepEqual(await one(() => ({ truncated: cut })).then(r => [r.name, r.persona]), ["小滿", "是老同學"], cut);
    const parts = ["[名字]小滿[/名字]", "[人設]是老同學[/人設]", "[性格]開朗[/性格]", "[簡介]愛跑步[/簡介]", "[關係]朋友[/關係]", "[反向關係]朋友[/反向關係]"];
    for (let i = 0; i < parts.length; i += 1) for (const order of [[...parts.slice(i), ...parts.slice(0, i)], [...parts.slice(i), ...parts.slice(0, i)].reverse()])
        for (const reply of [`[配角]${order.join("")}[/配角]`, order.join("\n"), { truncated: `[配角]${order.join("")}` }])
            assert.deepEqual(await one(() => reply), { ...npc("小滿"), relationLabel: "朋友" });
    setModel(() => card("別的名字"));
    assert.equal((await generateNamedSupportingCharacter(a, "小滿", "")).name, "小滿");
});

test("撞名看得出來是跟誰撞；只提醒，想留同名照樣建得起來", () => {
    const { a } = world();
    const now = [{ name: "甲" }, { name: "小 明" }];
    assert.deepEqual(findNpcNameClashes([npc("小滿"), npc(" 小滿 "), npc("小明"), npc("阿澈"), npc(" ")], now), ["batch", "batch", "existing", null, null]);
    assert.deepEqual(findNpcNameClashes([npc("小滿"), npc("阿澈")], now), [null, null]);
    materializeSupportingCharacter(npc("甲"), a);
    assert.equal(names().filter(name => name === "甲").length, 2);
});

test("同方向同文字的關係只加一條；已經重複的不改寫，提示詞只寫一次", async () => {
    const { a, b } = world();
    for (const label of ["同事", " 同事 "]) worlds.addCharacterWorldRelation("w", a, b, label);
    worlds.addCharacterWorldRelation("w", b, a, "同事");
    worlds.addCharacterWorldRelation("w", a, b, "鄰居");
    assert.deepEqual(worlds.getCharacterWorldGroup(a)!.relations.map(r => `${r.fromCharacterId === a ? "甲" : "乙"}${r.label}`), ["甲同事", "乙同事", "甲鄰居"]);

    const group = worlds.getCharacterWorldGroup(a)!;
    worlds.saveCharacterWorldGroups([{ ...group, relations: [relation("r1", a, b, "同學"), relation("r2", a, b, "同學"), relation("r3", b, a, "同學")] }]);
    const times = (text: string, line: string) => text.split(line).length - 1;
    const text = worlds.formatCharacterRelationsForPrompt(a);
    assert.equal(times(text, "甲是乙的同學"), 1);
    assert.equal(times(text, "乙是甲的同學"), 1);
    setModel(() => card("小滿"));
    await generateSupportingCharacters(a, "", 1);
    assert.equal(times(calls[0], "甲是乙的同學"), 1);
    assert.equal(worlds.getCharacterWorldGroup(a)!.relations.length, 3);
});

test("角色清單讀不到：世界成員和關係留著，這時候改世界也不清掉；讀到後照舊", () => {
    const { a, b, c } = world();
    worlds.addCharacterWorldRelation("w", a, b, "同事");
    const chars = kvGet(CHARS)!, saved = kvGet(WORLDS);
    for (const broken of [null, chars.slice(0, 40), "{}"]) {
        saveCharacters([]);
        if (broken === null) kvRemove(CHARS); else kvSet(CHARS, broken);
        assert.deepEqual(loadCharacters(), []);
        assert.deepEqual(worlds.getCharacterWorldGroup(a)!.memberIds, [a, b]);
        assert.equal(kvGet(WORLDS), saved);
    }
    worlds.renameCharacterWorldGroup("w", "學校");
    kvSet(CHARS, chars);
    const group = worlds.getCharacterWorldGroup(a)!;
    assert.deepEqual([group.name, group.memberIds, group.relations.length], ["學校", [a, b], 1]);
    assert.equal(worlds.getCharacterWorldGroupId(c), "far");
});

test("真的刪角色：世界成員和關係照樣清掉，刪到一位不剩也是", async () => {
    const { a, b } = world();
    worlds.addCharacterWorldRelation("w", a, b, "同事");
    await cleanupDeletedCharacter({ id: b, name: "乙" }, false, { cleanup: async () => undefined } as never);
    remove(b);
    const group = worlds.getCharacterWorldGroup(a)!;
    assert.deepEqual([group.memberIds, group.relations], [[a], []]);
    assert.doesNotMatch(kvGet(WORLDS)!, new RegExp(b));
    saveCharacters([]);
    assert.ok(worlds.loadCharacterWorldGroups().every(g => g.memberIds.length === 0));
    assert.doesNotMatch(kvGet(WORLDS)!, new RegExp(a));
});

test("刪世界：一起搬回預設世界的人關係留著；單獨搬走的照舊斷開", () => {
    const { a, b, c } = world();
    worlds.addCharacterWorldRelation("w", a, b, "同學");
    worlds.deleteCharacterWorldGroup("w");
    const home = worlds.getCharacterWorldGroup(a)!;
    assert.equal(home.id, worlds.DEFAULT_CHARACTER_WORLD_ID);
    assert.deepEqual(home.memberIds, [a, b]);
    assert.match(worlds.formatCharacterRelationsForPrompt(a), /甲是乙的同學/);
    assert.equal(worlds.getCharacterWorldGroupId(c), "far");
    worlds.moveCharacterToWorld(b, "far");
    assert.equal(worlds.loadCharacterWorldGroups().flatMap(g => g.relations).length, 0);
    assert.equal(worlds.areCharactersInSameWorld(b, c), true);
});
