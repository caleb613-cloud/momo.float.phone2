// 小紅書首頁：角色刪掉後，他的貼文不再出現；只是不列，存檔不動，別的頁照舊
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mountFile } from "./helpers/mount-file";
import * as db from "../../lib/xiaohongshu-storage";
import * as types from "../../lib/xiaohongshu-types";
import * as m from "../../lib/xiaohongshu-memory";
import * as ids from "../../lib/xiaohongshu-comment-ids";
import * as digits from "../../lib/number-draft";
import * as chars from "../../lib/character-storage";
import { kvRemove, kvSet } from "../../lib/kv-db";
import "./helpers/fake-idb";

/* eslint-disable @typescript-eslint/no-explicit-any */
Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame() { } });
const SECTION = '<section className="xhs-app cp-xhs-module">';
const source = readFileSync("components/xiaohongshu/xiaohongshu-app.tsx", "utf8");
assert.ok(source.includes(SECTION));
const probed = join(mkdtempSync(join(tmpdir(), "xhs-late-")), "app.tsx");
writeFileSync(probed, source.replace(SECTION, SECTION.slice(0, -1) + " data-qa={Object.assign(__probe,{activeHomeNotes,discoverNotes,profileNotes,shownNotifications,selectedNote,openNote,setHomeFeedTab,setProfileTab,getSiblingVideo,handleClearAllContent})}>"));

const note = (id: string, a: Record<string, unknown> = {}) => db.normalizeXiaohongshuNote({ id, title: id, body: "喝茶", source: "character", authorId: "gone", authorName: "晴", ...a })!;
const ROSTER = "ai_phone_characters_v1";
const roster = (...list: string[]) => chars.saveCharacters(list.map(id => ({ id, name: id, wechatID: id })) as never);

function open(notes: unknown[], hidden: string[] = [], changes: any = {}) {
    const p: any = {}, said: string[] = [];
    db.saveXiaohongshuState({ ...db.createDefaultXiaohongshuState(), notes, ...changes } as never);
    const view = mountFile(probed, "XiaohongshuApp", {
        "@/lib/xiaohongshu-storage": db, "@/lib/xiaohongshu-types": types, "@/lib/xiaohongshu-memory": m, "@/lib/xiaohongshu-comment-ids": ids, "@/lib/number-draft": digits,
        "@/lib/xiaohongshu-character-profile": { resolveCharacterXiaohongshuDisplayName: (c: any) => c.name },
        "@/lib/character-storage": chars,
        "@/lib/character-view": { hiddenIdsIn: () => hidden, isHiddenIn: (_: unknown, id: string) => hidden.includes(id), orderByCharacter: (x: any) => x },
        "@/components/ui/use-character-view": { useVisibleCharacters: (_: unknown, list: any[]) => list, useCharacterView: () => 0 },
    }, { __probe: p });
    let nodes: any[] = [], first: string[] | undefined;
    const render = () => { for (let i = 0; i < 3; i++) { nodes = view.render({ onClose() { }, onNotice: (s: string) => said.push(s) }); first ??= p.discoverNotes.map((n: any) => n.id); } };
    render();
    return { p, render, leave: view.leave, home: () => p.activeHomeNotes.map((n: any) => n.id).sort(), first: () => first, empty: () => nodes.some(n => n.type === "p" && n.props.children === "還沒有小紅書內容") };
}

test("角色刪了：首頁三個分頁都不列他的貼文，第一眼就沒有；自己、路人、還在的角色照列", () => {
    roster("here");
    const all = ["post", "video"].flatMap(type => [
        note(`${type}-gone`, { type }), note(`${type}-here`, { type, authorId: "here" }),
        note(`${type}-npc`, { type, source: "npc", authorId: "xhs_npc_1", authorName: "路人" }), note(`${type}-me`, { type, source: "user", authorId: "user" }),
    ]);
    const { p, render, home, first, leave } = open(all, [], { socialGraph: { followers: [], following: [{ id: "gone", name: "晴", type: "character", followedAt: "2026-01-01T00:00:00Z" }, { id: "here", name: "here", type: "character", followedAt: "2026-01-01T00:00:00Z" }] } });
    assert.deepEqual(home(), ["post-here", "post-me", "post-npc"]);
    assert.equal(first()?.includes("post-gone"), false);
    p.setHomeFeedTab("video"); render();
    assert.deepEqual(home(), ["video-here", "video-me", "video-npc"]);
    p.setHomeFeedTab("follow"); render();
    assert.deepEqual(home(), ["post-here", "video-here"]);
    assert.equal(db.loadXiaohongshuState().notes.length, all.length, "存檔不動");
    leave();
});

test("角色全刪光也算刪了，用原本的空狀態；清單讀不到就先照列", () => {
    roster();
    const wiped = open([note("n")]);
    assert.deepEqual(wiped.home(), []);
    assert.ok(wiped.empty());
    wiped.leave();
    kvRemove(ROSTER);
    chars.loadCharacters();
    const missing = open([note("n")]);
    assert.deepEqual(missing.home(), ["n"]);
    missing.leave();
    kvSet(ROSTER, "{壞掉");
    const broken = open([note("n")]);
    assert.deepEqual(broken.home(), ["n"]);
    broken.leave();
});

test("小紅書開著時角色加回來或刪掉，首頁跟著變", () => {
    roster("here");
    const { home, render, leave } = open([note("n")]);
    assert.deepEqual(home(), []);
    roster("here", "gone"); render();
    assert.deepEqual(home(), ["n"]);
    roster("here"); render();
    assert.deepEqual(home(), []);
    leave();
});

test("隱藏的角色照舊：貼文不列，放出來就回來", () => {
    roster("gone");
    for (const [hidden, want] of [[["gone"], []], [[], ["n"]]] as [string[], string[]][]) {
        const { home, leave } = open([note("n")], hidden);
        assert.deepEqual(home(), want);
        leave();
    }
});

test("別的頁照舊：收藏列得到、點得開，影片還能滑到上下一支；清空首頁也照樣一起清", () => {
    roster("here");
    const at = (day: number) => `2026-01-0${day}T00:00:00.000Z`;
    const video = (id: string, day: number, a = {}) => note(id, { type: "video", createdAt: at(day), updatedAt: at(day), ...a });
    const { p, render, leave } = open([video("old", 1, { authorId: "here" }), video("kept", 2, { saved: true }), video("new", 3, { authorId: "here" })],
        [], { notifications: [db.makeXiaohongshuNotification({ type: "comment", actorName: "晴", noteId: "kept", text: "嗨", unread: true } as never)] });
    p.setProfileTab("saved"); render();
    assert.deepEqual(p.profileNotes.map((n: any) => n.id), ["kept"]);
    p.openNote("kept"); render();
    assert.equal(p.selectedNote?.id, "kept");
    assert.deepEqual([p.getSiblingVideo("previous")?.id, p.getSiblingVideo("next")?.id], ["new", "old"]);
    p.handleClearAllContent(); render();
    assert.deepEqual([...db.loadXiaohongshuState().feedHiddenNoteIds].sort(), ["kept", "new", "old"]);
    leave();
});
