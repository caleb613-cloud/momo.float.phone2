// 內建桌遊預設同桌、專注陪伴照世界觀、小紅書網友台灣口吻：真正送出去的內容，假網路、假資料。
import "./helpers/env";
import "./helpers/fake-idb";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CHAR, MEMORY_NO_MEET, setupStoryMeet, setWorldView, USER_NAME, WORLD_LORE } from "./helpers/story-meet-setup";
import { textOf, type Captured } from "./helpers/her-setup";
import { DEFAULT_XIAOHONGSHU_SETTINGS, XIAOHONGSHU_NPC_TONE_LINE, XIAOHONGSHU_PASSERBY_TONE_LINE } from "../../lib/xiaohongshu-types";
import { normalizeXiaohongshuNote } from "../../lib/xiaohongshu-storage";

const sink: Captured[] = [];
before(async () => { await setupStoryMeet(sink); });
const dump = (name: string, text: string) => { if (process.env.DUMP) fs.appendFileSync(process.env.DUMP, `\n##### ${name}\n${text}\n`); };
const HEAD = "### 桌上的見面（這一點最優先）";
const count = (hay: string, needle: string) => hay.split(needle).length - 1;
async function sent(run: () => Promise<unknown>): Promise<string> {
    sink.length = 0;
    await run().catch(() => undefined);
    assert.equal(sink.length, 1, "只打一次");
    return sink[0].messages.map(textOf).join("\n\n");
}

test("真心話、鬥地主：哪種世界觀都坐同一桌，其他設定照送；自製遊戲不帶", async () => {
    const { buildGameRolePackage } = await import("../../lib/game-engine");
    const pack = async (recent: boolean) => (await buildGameRolePackage({ characterId: CHAR, mode: "light", recent })).messages.map(textOf).join("\n\n");
    for (const view of ["default", "parallel", "aware_fiction", "ai_self", "same_far"] as const) {
        await setWorldView(view, view === "parallel" ? "no" : "");
        sink.length = 0;
        const text = await pack(true);
        assert.equal(sink.length, 0, "不多打一次");
        assert.equal(count(text, HEAD), 1, view);
        assert.ok(text.includes(`你和${USER_NAME}、其他玩家就坐在同一張桌子旁`) && text.includes("禁止把兩人的互動寫成隔著手機"));
        assert.ok(text.includes(WORLD_LORE) && text.includes(MEMORY_NO_MEET) && text.includes("說話慢，愛逗人"), "其他設定照送");
        assert.ok(!text.includes("也不要有見面場景") && !text.includes("那邊現在"), view);
        assert.ok(!(await pack(false)).includes(HEAD), "自製遊戲不帶");
        if (view === "parallel") dump("桌遊角色包 平行世界", text);
    }
});

test("專注陪伴：見得到面照舊在旁邊，見不到面、平常只靠手機的隔著手機陪", async () => {
    const focus = await import("../../lib/focus");
    const say = () => sent(() => focus.sayFocusEnd({ id: "f", characterId: CHAR, phase: "focus", minutes: 25, calls: 0, lines: {}, fired: {} } as never));
    for (const [view, meet, near] of [["default", "", true], ["parallel", "", false], ["aware_fiction", "", false], ["ai_self", "", false], ["same_far", "", false], ["default", "no", false]] as const) {
        await setWorldView(view, meet);
        const text = await say();
        assert.equal(text.includes("你在旁邊陪伴。"), near, view);
        assert.equal(text.includes(`你人不在${USER_NAME}身邊，禁止說得像坐在旁邊`), !near, view);
        if (view === "parallel") dump("專注 平行世界", text);
    }
});

test("小紅書：網友五個入口都是台灣口吻，自訂提示詞也帶；角色入口只管路人", async () => {
    await setWorldView("default");
    const xhs = await import("../../lib/xiaohongshu-engine");
    const at = new Date().toISOString();
    const note = normalizeXiaohongshuNote({ id: "n1", type: "post", source: "user", authorId: "user", authorName: "花店小帳", title: "橘貓", body: "賴在花旁邊睡著了", tags: [], comments: [], createdAt: at, updatedAt: at })!;
    const comment = { id: "c1", noteId: "n1", authorType: "user", authorId: "user", authorName: "花店小帳", text: "歡迎來玩", createdAt: at } as never;
    for (const set of [DEFAULT_XIAOHONGSHU_SETTINGS, { ...DEFAULT_XIAOHONGSHU_SETTINGS, npcFeedPrompt: "我自己寫的 #附近筆記", npcDmReplyPrompt: "我自己寫的" }]) {
        const runs = [
            () => xhs.generateXiaohongshuNpcFeed(set),
            () => xhs.generateXiaohongshuNpcReactionForUserPost(note, set),
            () => xhs.generateXiaohongshuNpcReplyToUserComment(note, comment, set),
            () => xhs.generateXiaohongshuNpcMoreComments(note, set),
            () => xhs.generateXiaohongshuNpcDmReply({ threadName: "晚睡的橘子", userName: "花店小帳", latestUserText: "有", settings: set, messages: [] as never }),
        ];
        for (const run of runs) {
            const text = await sent(run);
            assert.equal(count(text, XIAOHONGSHU_NPC_TONE_LINE), 1);
            assert.equal(count(text, "【感情不是買賣】"), 1);
            assert.ok(!/求助、種草|看戲(的)?[、/]蹲後續/.test(text));
        }
    }
    const roles = [
        () => xhs.generateXiaohongshuCharacterActivity(CHAR, [note]),
        () => xhs.generateXiaohongshuCharacterReactionToUserPost(CHAR, note),
        () => xhs.generateXiaohongshuCharacterReplyToUserComment(CHAR, note, comment),
        () => xhs.generateXiaohongshuCharacterMentionReply(CHAR, note, comment),
    ];
    for (const run of roles) {
        const text = await sent(run);
        assert.equal(count(text, XIAOHONGSHU_PASSERBY_TONE_LINE), 1);
        assert.ok(!text.includes(XIAOHONGSHU_NPC_TONE_LINE) && !/看戲(的)?[、/]蹲後續/.test(text));
    }
    dump("小紅書 角色回覆", await sent(roles[1]));
});
