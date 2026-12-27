// 故事類 App（漫卷、共創、冒險）：角色是平行、架空，角色卡、世界書、記憶都寫不能見面時，
// 送出去的內容要寫明故事裡見得到面；其他設定照送、不多打一次；其他 App 不受影響。
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { capture, CHAR, CHAR_NAME, USER_NAME, MEMORY_NO_MEET, setupStoryMeet, setWorldView, storyEntries, WORLD_LORE } from "./helpers/story-meet-setup";
import type { Captured } from "./helpers/her-setup";
import "./helpers/fake-idb";
import { ADVENTURE_DM_MEET_LINE, buildStoryMeetBlock } from "../../lib/story-meet";

const sink: Captured[] = [];
const HEAD = "### 故事裡的見面（這一點最優先）";
const WITH_CARD = ["漫卷/開頭", "漫卷/續寫與選項", "共創/寫作", "共創/討論", "冒險/角色回應（事件裡、自由交流）", "冒險/角色回應離開事件"];
const DM = ["冒險/事件開場", "冒險/每輪裁定與下一步選項", "冒險/結局"];
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

before(async () => { await setupStoryMeet(sink); });

for (const view of ["parallel", "aware_fiction", "default", "ai_self"] as const) {
    test(`三個故事 App 每個入口（世界觀 ${view}）：寫明見得到面，一次請求，其他設定照送`, async () => {
        await setWorldView(view, view === "parallel" || view === "aware_fiction" ? "no" : "");
        for (const entry of await storyEntries()) {
            const id = `${entry.app}/${entry.name}`;
            const { text, calls } = await capture(sink, entry);
            assert.equal(calls, 1, `${id} 只送一次`);
            assert.equal(count(text, HEAD), WITH_CARD.includes(id) ? 1 : 0, id);
            assert.equal(count(text, ADVENTURE_DM_MEET_LINE), DM.includes(id) ? 1 : 0, id);
            if (WITH_CARD.includes(id)) {
                assert.ok(text.includes(WORLD_LORE) && text.includes("任何人都不能跨世界見面") && text.includes(MEMORY_NO_MEET), `${id} 世界書與記憶照送`);
                assert.ok(text.includes("說話慢，愛逗人") && text.includes("你住在另一個世界"), `${id} 角色卡照送`);
                assert.ok(text.lastIndexOf(HEAD) > text.lastIndexOf("</shortTermMemory>"), `${id} 放在前文之後`);
                assert.ok(!text.includes("也不要有見面場景"), `${id} 本體角色也不帶「不要有見面場景」`);
            } else {
                assert.ok(!text.includes("任何人都不能跨世界見面"), `${id} 沒有帶到不能見面的設定`);
            }
        }
    });
}

test("共用組裝程式：只有劇情、漫卷、共創、冒險、黑市小劇場、內建桌遊會開這條規則", () => {
    const root = path.join(__dirname, "../../lib");
    const users = (fs.readdirSync(root, { recursive: true }) as string[])
        .filter(f => /\.tsx?$/.test(f) && /storyMeet: "/.test(fs.readFileSync(path.join(root, f), "utf8"))).sort();
    assert.deepEqual(users, ["black-market-scene-engine.ts", "cocreate-engine.ts", "game-engine.ts", "map-rpg-engine.ts", "story-engine.ts", "vn-engine.ts"]);
});

test("規則一律寫「禁止」，不寫「不要」", () => {
    for (const text of [buildStoryMeetBlock("story", "小禾"), buildStoryMeetBlock("vn", "小禾"), buildStoryMeetBlock("cocreate", "小禾"), buildStoryMeetBlock("adventure", "小禾"), buildStoryMeetBlock("theater", "小禾"), buildStoryMeetBlock("table", "小禾"), ADVENTURE_DM_MEET_LINE]) {
        assert.ok(text.includes("禁止") && !text.includes("不要"), text);
    }
});

test("沒有使用者名字時寫「對方」，不把佔位字放進句子", () => {
    assert.ok(buildStoryMeetBlock("vn", "User").includes("你和對方就在同一個世界"));
    assert.ok(buildStoryMeetBlock("vn", "小禾").includes("你和小禾就在同一個世界"));
});

test("黑市小劇場：寫明見得到面，放在劇情指令前面，一次請求，其他設定照送", async () => {
    await setWorldView("parallel", "no");
    const bs = await import("../../lib/black-market-storage");
    const { generateBlackMarketSceneReply } = await import("../../lib/black-market-scene-engine");
    for (const template of bs.getBlackMarketCatalog()) bs.copyBlackMarketTheaterToVault(template);
    const theaters = bs.loadBlackMarketState().ownedTheaters;
    assert.ok(theaters.length >= 3);
    for (const theater of theaters) {
        const { session } = bs.startBlackMarketSceneSession({ localTheaterId: theater.localId, characterId: CHAR, characterName: CHAR_NAME, userName: USER_NAME });
        const { text, calls } = await capture(sink, { app: "黑市", name: theater.templateSnapshot.title, run: () => generateBlackMarketSceneReply(session!.id, "我走到你旁邊") } as never);
        assert.equal(calls, 1);
        assert.equal(count(text, buildStoryMeetBlock("theater", USER_NAME)), 1);
        assert.ok(text.indexOf(HEAD) < text.indexOf("<scene_directive>"), "劇情指令排在最後");
        assert.ok(text.includes(WORLD_LORE) && text.includes(MEMORY_NO_MEET) && text.includes("說話慢，愛逗人"), "其他設定照送");
    }
});

for (const view of ["parallel", "aware_fiction", "ai_self"] as const) test(`劇情（世界觀 ${view}）：一般、獨立分線、多人都寫明見得到面，只有一次；她自己寫隔著兩個世界的照她的；不當成真的見過面`, async () => {
    await setWorldView(view, view === "ai_self" ? "" : "no");
    const { generateStoryCompletion } = await import("../../lib/story-engine");
    const { createCharacter, loadCharacters, saveCharacters } = await import("../../lib/character-storage");
    if (!loadCharacters().some(c => c.id === "c_other")) saveCharacters([...loadCharacters(), { ...createCharacter({ name: "小晴", persona: "開書店的人。", avatar: null, tags: [] } as never), id: "c_other" }]);
    const mine = "這一局我們隔著兩個世界，只能寫信。";
    const history = [{ id: "m1", sessionId: "s", role: "user", rawContent: mine, createdAt: new Date().toISOString() }] as never;
    for (const options of [{}, { storyMemory: { independent: true } }, { participantIds: [CHAR, "c_other"] }]) {
        const { text, calls } = await capture(sink, { app: "劇情", name: "續寫", run: () => generateStoryCompletion(CHAR, history, options as never) } as never);
        assert.equal(calls, 1);
        assert.equal(count(text, HEAD), 1);
        assert.equal(count(text, buildStoryMeetBlock("story", USER_NAME)), 1);
        assert.ok(text.includes(mine));
        assert.match(text, /例外：小禾在劇情設定或自己寫的內容裡[^\n]*就照小禾寫的/);
        assert.match(text, /不是真的發生過的事；故事外禁止當成兩人真的見過面/);
        assert.equal(count(text, "角色的小動作（包含角色卡寫的習慣動作）"), 1, "小動作那條沒有重複");
        assert.ok(text.includes("說話慢，愛逗人"));
    }
});

test("私聊、線下不帶劇情的見面規則", async () => {
    const source = fs.readFileSync(path.join(__dirname, "../../lib/chat-engine.ts"), "utf8") + fs.readFileSync(path.join(__dirname, "../../lib/group-chat-engine.ts"), "utf8");
    assert.ok(!/storyMeet/.test(source));
});
