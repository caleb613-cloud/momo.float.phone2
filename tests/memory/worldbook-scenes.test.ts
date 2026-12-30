// 世界書使用場合：群聊線下不送只限打字的；同一次請求裡內文一字不差的條目只送一份；沒設新場合的照舊
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { assembleGroupPromptPayload, assemblePromptPayload } from "../../lib/llm-prompt-assembler";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { parseWorldBookFromJson } from "../../lib/settings-storage";
import type { WorldBookEntry, WorldBookScene } from "../../lib/settings-types";
import { DEFAULT_WORLD_BOOK_SCENES, dropRepeatedEntries, entryInScenes, scenesForTags } from "../../lib/worldbook-scenes";

let uid = 0;
const entry = (content: string, over: Partial<WorldBookEntry> = {}): WorldBookEntry => ({ uid: `e${uid++}`, key: "", content, comment: "", use_regex: false, disable: false, constant: true, position: 1, insertion_order: 100, role: 0, ...over }) as WorldBookEntry;
const book = (id: string, entries: WorldBookEntry[]) => ({ id, name: id, entries });
const textOf = (messages: ReadonlyArray<{ content: unknown }>) => messages.map(m => String(m.content)).join("\n");
const times = (text: string, mark: string) => text.split(mark).length - 1;
const args = (tags: string[]) => ({ history: [], preset: createBuiltinPreset(), regexes: [], userName: "小滿", timeAware: false, appId: tags[0], appTags: tags });
const people = (tags: string[], books: unknown[][]) => textOf(assembleGroupPromptPayload({ ...args(tags), groupName: "群", members: books.map((worldBooks, i) => ({ character: { id: `c${i}`, name: ["周遠", "林澄", "阿澈"][i], persona: "船長" }, worldBooks })) } as never));
const one = (tags: string[], worldBooks: unknown[]) => textOf(assemblePromptPayload({ ...args(tags), worldBooks, character: { id: "c0", name: "周遠", persona: "船長" } } as never));

const TAGS = { 私聊: ["chat", "text"], 語音: ["chat", "voice"], 視訊: ["chat", "video"], 追發: ["chat", "text", "followup"], 線下: ["chat", "offline"], 群聊: ["group_chat", "text"], 群聊語音: ["group_chat", "voice"], 群聊線下: ["group_chat", "offline"], 日記: ["diary", "entries"] };

test("沒設「只限打字」的條目，每個場合用不用都跟以前一樣", () => {
    const before: Record<string, WorldBookScene[]> = { 私聊: ["private"], 語音: ["private"], 視訊: ["private"], 追發: ["proactive"], 線下: ["offline"], 群聊: ["group"], 群聊語音: ["group"], 群聊線下: ["group", "offline"], 日記: ["other_apps"] };
    const places: WorldBookScene[] = ["private", "proactive", "group", "offline", "other_apps", "memory"];
    for (let bits = 0; bits < 64; bits += 1) {
        const scenes = places.filter((_, i) => bits & (1 << i)), allowed = scenes.length ? scenes : DEFAULT_WORLD_BOOK_SCENES;
        for (const [name, tags] of Object.entries(TAGS)) assert.equal(entryInScenes({ scenes }, scenesForTags(tags)), before[name].some(scene => allowed.includes(scene)), `${name} ${scenes}`);
        assert.equal(entryInScenes({ scenes }, ["memory"]), allowed.includes("memory"));
    }
});

test("只限打字：縮小私聊、主動、群聊；線下和通話不送，另外勾了線下的照送", () => {
    const where = (scenes: WorldBookScene[]) => Object.entries(TAGS).filter(([, tags]) => entryInScenes({ scenes }, scenesForTags(tags))).map(([name]) => name);
    assert.deepEqual(where(["group", "typing"]), ["群聊"]);
    assert.deepEqual(where(["group"]), ["群聊", "群聊語音", "群聊線下"]);
    assert.deepEqual(where(["private", "typing"]), ["私聊"]);
    assert.deepEqual(where(["group", "offline", "typing"]), ["線下", "群聊", "群聊線下"]);
    assert.deepEqual(where(["typing"]), ["私聊", "追發", "群聊"]);
    assert.equal(entryInScenes({ scenes: ["typing"] }, ["memory"]), false);
});

test("群聊線下：共用的只送一份、只限打字的不送、只勾群聊的照送；打字群聊和私聊線下各自照常", () => {
    const chatRules = () => book("g", [entry("共用規則甲。", { scenes: ["group"] }), entry("訊息寫短一點。", { scenes: ["group", "typing"] }), entry("誰在場照名單。", { scenes: ["group"] })]);
    const storyRules = () => book("s", [entry("共用規則甲。", { scenes: ["offline"] }), entry("光影寫細。", { scenes: ["offline"] })]);
    const both = [chatRules(), storyRules()];
    const count = (text: string) => ["共用規則甲。", "訊息寫短一點。", "誰在場照名單。", "光影寫細。"].map(mark => times(text, mark));
    assert.deepEqual(count(people(TAGS.群聊線下, [both, both])), [1, 0, 1, 1]);
    assert.deepEqual(count(people(TAGS.群聊, [both, both])), [1, 1, 1, 0]);
    assert.deepEqual(count(one(TAGS.線下, both)), [1, 0, 0, 1]);
    // 群聊那本大家共用、線下那本只有周遠綁：周遠那份跟共用的重複，不再送
    assert.deepEqual(count(people(TAGS.群聊線下, [both, [both[0]]])), [1, 0, 1, 1]);
});

test("各自綁各自的書：另一位那份不會因為一樣就不見；寫到 {{char}} 的各人各一份", () => {
    const own = (id: string) => [book(id, [entry("話少一點。"), entry("{{char}}怕冷。")])];
    const text = people(TAGS.群聊, [own("a"), own("b")]);
    assert.deepEqual([times(text, "話少一點。"), times(text, "周遠怕冷。"), times(text, "林澄怕冷。")], [2, 1, 1]);
    // 共用書只有前兩位綁，第三位自己那本寫一樣的：他的照送
    const shared = book("x", [entry("話少一點。")]);
    assert.equal(times(people(TAGS.群聊, [[shared], [shared], own("c")]), "話少一點。"), 2);
});

test("重複的留離最新訊息最近的那條；差一個字、發話身分不同、空白的都不動；存著的書不改", () => {
    const far = entry("同一段。", { position: 0 }), near = entry(" 同一段。\n", { position: 4, depth: 1 }), mid = entry("同一段。", { position: 4, depth: 4 });
    const other = entry("同一段！"), user = entry("同一段。", { position: 4, depth: 0, role: 1 }), blank = [entry(""), entry("")];
    const items = [far, near, mid, other, user, ...blank], before = JSON.stringify(items);
    assert.deepEqual(dropRepeatedEntries(items, item => item), [near, other, user, ...blank]);
    assert.equal(JSON.stringify(items), before);
    const twice = [book("p", [entry("私聊也一樣。")]), book("q", [entry("私聊也一樣。")])];
    assert.equal(times(one(TAGS.私聊, twice), "私聊也一樣。"), 1);
});

test("匯入檔寫 typing：真的匯入流程讀得到；認不得的代號拿掉", () => {
    const parsed = parseWorldBookFromJson(JSON.stringify({ name: "群聊規則", entries: [{ content: "訊息寫短一點。", constant: true, scenes: ["group", "typing", "call"] }] }))!;
    assert.deepEqual(parsed.entries[0].scenes, ["group", "typing"]);
});
