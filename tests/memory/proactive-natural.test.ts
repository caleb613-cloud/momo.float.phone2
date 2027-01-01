// 他先開口的四種（固定時間、冷場重連、稍後聯絡、追發）：隔多久是背景、一次一件事、不說衝突的事；她傳訊息時的一般回覆一個字都不變
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { adaptFactoryTone, FOLLOW_UP_GAP_LINE, PREV_FOLLOW_UP_GAP_LINE, PREV_PROACTIVE_CONTENT_LINES, PREV_PROACTIVE_GAP_LINE, PROACTIVE_GAP_LINE, PROACTIVE_LIMITS, PROACTIVE_OPEN_RULE, LEGACY_PROACTIVE_OPEN_RULE, PREV_PROACTIVE_OPEN_RULE, PREV_PROACTIVE_OPEN_RULE_2 } from "../../lib/chat-alive";
import { loadRealWorldSettings, saveRealWorldSettings, type RealWorldCharacter } from "../../lib/real-world/types";
import { loadPresets, savePresets } from "../../lib/settings-storage";
import { loadChatAppSettings, saveChatAppSettings } from "../../lib/chat-storage";
import { scheduleLinkBackfill } from "../../lib/memory-link-backfill";
import { loadMemoryEntriesByType } from "../../lib/memory-storage";
import "./helpers/fake-idb";
import { HOUR, MIN, herHistory, installFakeNetwork, setupHer, textOf } from "./helpers/her-setup";

const NOW = Date.parse("2026-12-22T13:30:00Z");
let env: Awaited<ReturnType<typeof setupHer>>;
before(async () => {
    installFakeNetwork([]); env = await setupHer(NOW);
    // 記憶之間的連結平常等 1.5 秒才在背景補，補完想起的先後會變；前後組兩次要比一字不差，先補好再開始
    const memories = await loadMemoryEntriesByType(env.priv.contactId, "long_term");
    await new Promise<void>(done => { assert.ok(scheduleLinkBackfill(env.priv.contactId, memories, { scheduler: run => run(), onSettled: done })); });
});

const PATHS = {
    固定時間: { appTags: ["chat", "text", "user_timed_wake"], timedWakeElapsedMinutes: 300 },
    冷場重連: { appTags: ["chat", "text", "idle_wake"], timedWakeElapsedMinutes: 300 },
    稍後聯絡: { appTags: ["chat", "text", "timed_wake"], timedWakeElapsedMinutes: 60, timedWakeIntent: "問書看完沒" },
    追發: { appTags: ["chat", "text", "followup"], followUpCount: 1, followUpDelay: 120 },
};
const LOCAL = { paceMarks: true, now: NOW }, CLOUD = { noLiveLocation: true, now: NOW + MIN };
async function build(options: object, replying = false): Promise<string[]> {
    const history = herHistory(env.priv.id, NOW).slice(0, -2);
    history.push({ id: "a_last", sessionId: env.priv.id, role: "assistant", content: "好，晚點說。", status: "sent", createdAt: new Date(NOW - 5 * HOUR).toISOString() });
    if (replying) history.push({ id: "u_now", sessionId: env.priv.id, role: "user", content: "我回來了", status: "sent", createdAt: new Date(NOW - MIN).toISOString() });
    return (await buildChatPromptMessages(env.priv as never, history as never, options as never)).llmMessages.map(message => `${message.role}\n${textOf(message)}`);
}
/** 新的出廠文字換回舊的那份 */
const older = (text: string) => text.replaceAll(PROACTIVE_LIMITS, "").replaceAll(PROACTIVE_GAP_LINE, PREV_PROACTIVE_GAP_LINE).replaceAll(FOLLOW_UP_GAP_LINE, PREV_FOLLOW_UP_GAP_LINE);
const withPresets = async <T>(change: (text: string) => string, run: () => Promise<T>): Promise<T> => {
    const saved = loadPresets();
    savePresets(saved.map(preset => ({ ...preset, prompts: preset.prompts.map(prompt => ({ ...prompt, content: change(prompt.content ?? "") })) })));
    try { return await run(); } finally { savePresets(saved); }
};
const FIRST = "禁止猜小美";

test("四種主動、本地和雲端：限制各一次，舊的開頭不在了，隔多久還在、寫明是背景；原有的禁止都在", async () => {
    for (const [name, options] of Object.entries(PATHS)) for (const where of [LOCAL, CLOUD]) {
        const all = (await build({ ...options, ...where })).join("\n");
        assert.equal(all.split(FIRST).length - 1, 1, name);
        assert.ok(!all.includes("上一條訊息已經是約") && !all.includes("你已經在未收到"), name);
        if (name !== "稍後聯絡") assert.match(all, name === "追發" ? /背景，只用來判斷時段：你已主動傳送1條訊息，距上次(?:12\d|1[3-9]\d|[2-9]\d\d|\d{4,})秒/ : /背景，只用來判斷時段：小美 上一條訊息約 300 分鐘前/);
        assert.equal(all.split("禁止說：折騰").length - 1, 1, name);
        assert.ok(all.includes("不能實際見面，只能透過手機相處"), name);
        assert.ok(all.includes(name === "追發" ? "不要重複之前說過的話" : name === "稍後聯絡" ? "不要機械複述當時的想法" : "不要只丟一句空泛的「在幹嘛」「想你了」"), name);
        assert.ok(all.includes("如果決定靜默"), name);
    }
});

test("她傳訊息時的一般回覆、語音、線下：跟舊的出廠文字組出來完全相同", async () => {
    for (const appTags of [["chat", "text"], ["chat", "voice"], ["chat", "offline"]]) {
        const fresh = await build({ appTags, ...LOCAL }, true);
        assert.ok(!fresh.join("\n").includes(FIRST));
        assert.deepEqual(await withPresets(older, () => build({ appTags, ...LOCAL }, true)), fresh, appTags.join());
    }
});

test("手機裡存的是舊出廠文字：組出來跟新的一樣；她改過的那行不動，不會疊兩次", async () => {
    for (const options of Object.values(PATHS)) {
        const fresh = await build({ ...options, ...CLOUD });
        assert.deepEqual(await withPresets(older, () => build({ ...options, ...CLOUD })), fresh);
    }
    const old = `<idle_reconnect_instruction>\n${PREV_PROACTIVE_GAP_LINE}\n${PROACTIVE_OPEN_RULE}\n${PREV_PROACTIVE_CONTENT_LINES[0]}\n</idle_reconnect_instruction>`;
    const next = adaptFactoryTone(old);
    assert.equal(next, `<idle_reconnect_instruction>\n${PROACTIVE_GAP_LINE}\n${PROACTIVE_OPEN_RULE}\n${PREV_PROACTIVE_CONTENT_LINES[0]}${PROACTIVE_LIMITS}\n</idle_reconnect_instruction>`);
    assert.equal(adaptFactoryTone(next), next);
    const hers = `<idle_reconnect_instruction>\n${PREV_PROACTIVE_GAP_LINE}我自己加的\n想到什麼說什麼\n</idle_reconnect_instruction>`;
    assert.equal(adaptFactoryTone(hers), hers);
    assert.equal(adaptFactoryTone(PREV_PROACTIVE_CONTENT_LINES[0]), PREV_PROACTIVE_CONTENT_LINES[0], "別的條目剛好有同一句：不動");
});

test("開口那段：舊出廠原文整行一樣才換成新的；她加過、改過字的整行不動；原有的禁止還在", async () => {
    for (const old of [LEGACY_PROACTIVE_OPEN_RULE, PREV_PROACTIVE_OPEN_RULE, PREV_PROACTIVE_OPEN_RULE_2]) assert.equal(adaptFactoryTone(`前\n${old}\n後`), `前\n${PROACTIVE_OPEN_RULE}\n後`);
    for (const hers of [`${PREV_PROACTIVE_OPEN_RULE_2}多講貓`, `${PREV_PROACTIVE_OPEN_RULE}多講貓`, PREV_PROACTIVE_OPEN_RULE_2.replace("想念也要", "想念不用"), PROACTIVE_OPEN_RULE]) assert.equal(adaptFactoryTone(hers), hers);
    assert.ok(PROACTIVE_OPEN_RULE.includes("不要只丟一句空泛的「在幹嘛」「想你了」") && PROACTIVE_OPEN_RULE.includes("具體的由頭"));
    const swap = (text: string) => text.replaceAll(PROACTIVE_OPEN_RULE, PREV_PROACTIVE_OPEN_RULE_2);
    for (const [options, replying] of [[{ appTags: ["chat", "text"] }, true], [{ appTags: ["chat", "voice"] }, true], [{ appTags: ["chat", "offline"] }, true], ...Object.values(PATHS).map(path => [path, false])] as Array<[object, boolean]>) {
        const fresh = await build({ ...options, ...LOCAL }, replying);
        assert.deepEqual(await withPresets(swap, () => build({ ...options, ...LOCAL }, replying)), fresh);
        assert.ok(!fresh.join("\n").includes("說得出為什麼想起"));
        if (replying) assert.ok(!fresh.join("\n").includes("具體的由頭"));
    }
});

test("她設了則數範圍：主動訊息本地、雲端都帶；沒設就不多一個字", async () => {
    const saved = loadChatAppSettings();
    const range = "這次回覆一共傳 2 到 4 則訊息";
    for (const where of [LOCAL, CLOUD]) assert.ok(!(await build({ ...PATHS.冷場重連, ...where })).join("\n").includes("這次回覆一共傳"));
    saveChatAppSettings({ ...saved, replyCount: { limited: true, min: 2, max: 4 } });
    try {
        for (const options of Object.values(PATHS)) for (const where of [LOCAL, CLOUD]) {
            const all = (await build({ ...options, ...where })).join("\n");
            assert.equal(all.split(range).length - 1, 1);
            assert.ok(all.indexOf(range) > all.indexOf("禁止固定則數"), "放在後面，照她設的");
        }
    } finally { saveChatAppSettings(saved); }
});

test("見面設定四種（自訂條件、不能、可以、沒選）：條件原文有帶到，可以和沒選的請求裡沒有任何不能見面的設定", async () => {
    const saved = structuredClone(loadRealWorldSettings());
    const id = Object.keys(saved.characters)[0];
    const note = "書店辦活動時能在書店見面";
    const APART = /只能用特殊的方式見面|不能實際見面|偶爾才能實際見面|無法真的見面/;
    const cases: Array<[Partial<RealWorldCharacter>, string | null]> = [
        [{ worldView: "parallel", meetMode: "special", meetNote: note }, `只能用特殊的方式見面：${note}`],
        [{ worldView: "parallel", meetMode: "no" }, "不能實際見面，只能透過手機相處"],
        [{ worldView: "same", meetMode: "yes" }, null],
        [{ worldView: "same", meetMode: "" }, null],
    ];
    try {
        for (const [set, line] of cases) {
            saveRealWorldSettings({ ...saved, characters: { ...saved.characters, [id]: { ...saved.characters[id], meetNote: "", ...set } } });
            for (const options of Object.values(PATHS)) for (const where of [LOCAL, CLOUD]) {
                const all = (await build({ ...options, ...where })).join("\n");
                assert.equal(all.split("寫了條件而現在沒達到時，禁止說去接小美、去找小美或當面見").length - 1, 1);
                if (line) assert.ok(all.includes(line), line);
                else assert.doesNotMatch(all, APART);
            }
        }
    } finally { saveRealWorldSettings(saved); }
});
