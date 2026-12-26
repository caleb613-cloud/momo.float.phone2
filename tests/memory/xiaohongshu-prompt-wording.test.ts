// 小紅書提示詞：點讚、回覆對象的寫法；舊寫法與自訂提示詞照樣能用；網友不冒用角色名字；看圖時不送出沒換掉的代碼
import "./helpers/env";
import "./helpers/fake-idb";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { capture, CHAR, CHAR_NAME, setupStoryMeet } from "./helpers/story-meet-setup";
import type { Captured } from "./helpers/her-setup";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { adaptPresetFactoryText, toLegacyXiaohongshuWording, XIAOHONGSHU_WORDING_LINES } from "../../lib/preset-factory-compat";
import * as xhs from "../../lib/xiaohongshu-engine";
import { normalizeXiaohongshuNote, normalizeXiaohongshuSettings } from "../../lib/xiaohongshu-storage";
import { DEFAULT_XIAOHONGSHU_SETTINGS } from "../../lib/xiaohongshu-types";

const sink: Captured[] = [];
before(async () => { await setupStoryMeet(sink); });
const legacyLikes = (s: string) => /點贊|回覆物件/.test(s);

test("兩種寫法解析結果一樣：讚數、按讚的人、樓中樓、角色的延伸留言", () => {
    const NEW = {
        feed: "#首頁筆記1\n[作者]小河\n[標題]下雨\n[正文]雨\n[點讚]1.2萬\n[評論1作者]阿土\n[評論1內容]好美\n[評論2作者]阿水\n[評論2回覆對象]評論1\n[評論2內容]真的",
        reaction: "#使用者筆記互動\n[點讚]88\n[點讚使用者1]小河\n[點讚使用者2]小山",
        activity: "#評論1\n[筆記ID]n1\n[內容]哈\n[點讚]是\n[延伸1作者]小河\n[延伸1回覆對象]主評論\n[延伸1內容]笑\n[延伸2作者]小山\n[延伸2回覆對象]延伸1\n[延伸2內容]對\n#發帖1\n[標題]霧\n[正文]霧好大\n[點讚]300\n[點讚使用者1]小河",
        react: "#角色互動\n[評論]哈\n[點讚]是\n[延伸1作者]小河\n[延伸1回覆對象]主評論\n[延伸1內容]笑\n[延伸2作者]小山\n[延伸2回覆對象]延伸1\n[延伸2內容]對",
    };
    for (const conv of [(s: string) => s, toLegacyXiaohongshuWording]) {
        const [note] = xhs.parseXiaohongshuNpcFeed(conv(NEW.feed)).homeNotes;
        assert.equal(note.likeCount, 12000);
        assert.equal(note.comments[1].replyToCommentId, note.comments[0].id);
        const r = xhs.parseXiaohongshuNpcReaction(conv(NEW.reaction), "n1");
        assert.deepEqual([r.likeCount, r.recentLikeNames], [88, ["小河", "小山"]]);
        const a = xhs.parseXiaohongshuCharacterActivity(conv(NEW.activity), ["n1"]);
        assert.deepEqual([a.comments[0].liked, a.comments[0].thread?.map(t => t.replyTo), a.post?.likeCount, a.post?.recentLikeNames], [true, ["主評論", "延伸1"], 300, ["小河"]]);
        const c = xhs.parseXiaohongshuCharacterReaction(conv(NEW.react));
        assert.deepEqual([c.liked, c.thread?.map(t => t.replyTo)], [true, ["主評論", "延伸1"]]);
    }
});

test("內建預設：新寫法；存著舊副本的人送出時換新，自己改過的行原樣保留", () => {
    const entries = createBuiltinPreset().prompts.filter(p => (p.content ?? "").includes("<xiaohongshu_"));
    assert.ok(entries.length >= 4);
    const all = entries.flatMap(p => p.content.split("\n"));
    for (const line of XIAOHONGSHU_WORDING_LINES) assert.ok(all.includes(line), line);
    for (const p of entries) {
        assert.ok(!legacyLikes(p.content), p.identifier);
        assert.equal(adaptPresetFactoryText(toLegacyXiaohongshuWording(p.content)), p.content);
        const custom = toLegacyXiaohongshuWording(p.content).replace("[點贊]是或否", "[點贊]是或否（我自己加的）");
        if (custom.includes("我自己加的")) assert.ok(adaptPresetFactoryText(custom).includes("[點贊]是或否（我自己加的）"));
    }
    // 查手機的小紅書另外一套，不受影響
    const phone = createBuiltinPreset().prompts.find(p => (p.content ?? "").includes("<checkphone_xiaohongshu_instruction>"))!;
    assert.equal(adaptPresetFactoryText(phone.content), phone.content);
});

test("設定裡存著舊的預設提示詞：讀出來換新；自訂的原樣保留", () => {
    const keys = ["npcIdentityGuardPrompt", "npcFeedPrompt", "npcUserPostReactionPrompt", "npcCommentReplyPrompt", "npcMoreCommentsPrompt", "npcDmReplyPrompt"] as const;
    const old = Object.fromEntries(keys.map(k => [k, toLegacyXiaohongshuWording(DEFAULT_XIAOHONGSHU_SETTINGS[k])]));
    const read = normalizeXiaohongshuSettings(old);
    for (const k of keys) {
        assert.ok(!legacyLikes(DEFAULT_XIAOHONGSHU_SETTINGS[k]), k);
        assert.equal(read[k], DEFAULT_XIAOHONGSHU_SETTINGS[k], k);
        assert.equal(normalizeXiaohongshuSettings({})[k], DEFAULT_XIAOHONGSHU_SETTINGS[k], k);
    }
    const mine = "我自己寫的提示詞\n#附近筆記1\n[點贊]要很多\n[評論2回覆物件]隨便";
    assert.equal(normalizeXiaohongshuSettings({ npcFeedPrompt: mine }).npcFeedPrompt, mine);
    assert.equal(normalizeXiaohongshuSettings({ npcMoreCommentsPrompt: mine }).npcMoreCommentsPrompt, mine);
});

test("首頁：關注名單不列角色；網友用角色或使用者名字發的筆記不收，不多打一次", async () => {
    const real = globalThis.fetch;
    const feed = ["小河", CHAR_NAME, "小禾", "花店小帳"].map((n, i) => `#首頁筆記${i + 1}\n[作者]${n}\n[標題]第${i + 1}篇\n[正文]內容\n[點讚]5`).join("\n");
    let prompts: string[] = [];
    (globalThis as { fetch: unknown }).fetch = async (_u: string, init: { body: string }) => {
        prompts.push(JSON.stringify(JSON.parse(init.body).messages));
        return new Response(JSON.stringify({ choices: [{ message: { content: feed }, finish_reason: "stop" }] }), { status: 200 });
    };
    try {
        const at = new Date().toISOString();
        const notes = await xhs.generateXiaohongshuNpcFeed(DEFAULT_XIAOHONGSHU_SETTINGS, [
            { type: "character", id: CHAR, name: CHAR_NAME, followedAt: at },
            { type: "npc", id: "npc1", name: "晚睡的橘子", followedAt: at },
        ], "海邊", "花店小帳");
        assert.deepEqual(notes.map(n => n.authorName), ["小河"]);
        assert.equal(prompts.length, 1);
        const list = prompts[0].slice(prompts[0].indexOf("使用者當前關注的小紅書帳號"));
        assert.ok(list.includes("晚睡的橘子") && !list.includes(CHAR_NAME));
        prompts = [];
        await xhs.generateXiaohongshuNpcFeed(DEFAULT_XIAOHONGSHU_SETTINGS, [{ type: "character", id: CHAR, name: CHAR_NAME, followedAt: at }], "", "");
        assert.ok(!prompts[0].includes("使用者當前關注的小紅書帳號"));
    } finally { globalThis.fetch = real; }
});

test("看圖時：三個入口都沒有送出沒換掉的代碼", async () => {
    const { saveApiConfigs } = await import("../../lib/settings-storage");
    saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m", enableImageRecognition: true } as never]);
    const { saveChatImageToIndexedDB } = await import("../../lib/chat-asset-storage");
    (globalThis as { FileReader?: unknown }).FileReader = class {
        result = ""; onload?: () => void;
        readAsDataURL(blob: Blob) { void blob.arrayBuffer().then(b => { this.result = `data:${blob.type};base64,${Buffer.from(b).toString("base64")}`; this.onload?.(); }); }
    };
    const imageAssetId = await saveChatImageToIndexedDB(new Blob([Buffer.from("R0lGODlhAQABAAAAACw=", "base64")], { type: "image/gif" }));
    const at = new Date().toISOString();
    const note = normalizeXiaohongshuNote({ id: "n1", type: "post", source: "user", authorId: "user", authorName: "花店小帳", title: "橘貓", body: "睡著了", tags: [], imageAssetId, comments: [], createdAt: at, updatedAt: at })!;
    const mine = { id: "c1", noteId: "n1", authorType: "user", authorId: "user", authorName: "花店小帳", text: "你看牠", createdAt: at } as never;
    for (const run of [
        () => xhs.generateXiaohongshuCharacterReactionToUserPost(CHAR, note),
        () => xhs.generateXiaohongshuCharacterReplyToUserComment(CHAR, note, mine),
        () => xhs.generateXiaohongshuCharacterMentionReply(CHAR, note, mine),
    ]) {
        const { calls } = await capture(sink, { app: "小紅書", name: "看圖", run } as never);
        const sent = JSON.stringify(sink[0].messages);
        assert.equal(calls, 1);
        assert.ok(sent.includes("請結合上面的筆記") && sent.includes("image_url"), "有帶圖");
        assert.ok(!/\{\{\s*xiaohongshu/.test(sent));
    }
    assert.ok(!/makeVisionMessage\("[^"]*\{\{/.test(readFileSync(new URL("../../lib/xiaohongshu-engine.ts", import.meta.url), "utf8")));
});
