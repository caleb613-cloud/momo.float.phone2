// 查錯報告標「懷疑」的，只收會認錯人、記錯事的那幾項。每項都含平常操作照舊
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { localFn } from "./helpers/local-fn";
import { mountFile } from "./helpers/mount-file";
import * as vocab from "../../lib/vocab";
import * as speech from "../../lib/vocab-speech";
import * as gone from "../../lib/gone";
import * as kv from "../../lib/kv-db";
import { localDateString, userLetterZone } from "../../lib/future-letters";
import { specialDaysAhead } from "../../lib/his-letters";
import { nextDay, zonedDay } from "../../lib/letter-post";
import { saveCalendarWeekPlan } from "../../lib/calendar-storage";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadChatMessages } from "../../lib/chat-storage";

test("寫信提示：她行事曆上跟別的角色過的紀念日不拿給他看；寫到他的、沒寫是誰的照舊", () => {
    const { id } = newChar({ name: "周遠" }), { id: other } = newChar({ name: "葉林澄" });
    saveCharacters([{ ...loadCharacters()[0], id, name: "周遠" }, { ...loadCharacters()[0], id: other, name: "葉林澄" }]);
    const date = nextDay(zonedDay(new Date(), userLetterZone()), 2);
    const say = (title: string, who = id, over: object = {}) => {
        saveCalendarWeekPlan({ id: "w", ownerType: "user", ownerId: "self", weekStart: getWeekStartIso(new Date(`${date}T12:00:00`)), updatedAt: "", items: [{ id: "i1", date, weekday: "", startTime: "18:00", endTime: "20:00", location: "", title, colorKey: "blue", source: "manual", createdAt: "", updatedAt: "", ...over }] } as never);
        return specialDaysAhead(who, "小滿", { his: "", hers: "" });
    };
    assert.deepEqual([say("和林澄過情人節", id, { kind: "meetup" }), say("葉林澄生日"), say("週年晚餐", id, { detail: "和林澄吃" })], [[], [], []]);
    assert.deepEqual(say("和林澄過情人節", other), ["小滿行事曆上的「和林澄過情人節」，還有 2 天"]);
    assert.deepEqual([say("周遠生日，找林澄訂蛋糕"), say("媽媽生日")], [["小滿行事曆上的「周遠生日，找林澄訂蛋糕」，還有 2 天"], ["小滿行事曆上的「媽媽生日」，還有 2 天"]]);
});

test("一起聽：記送出時放的那首；線下、群聊、關掉的、失敗的不記", async () => {
    const run = async (session: object, options?: object, end: () => unknown = () => ({})) => {
        const kept: string[] = []; let title: string | null = "甲曲", off = false;
        const go = localFn("lib/chat-engine.ts", "generateChatCompletion", {
            generateChatCompletionCore: async () => { title = "乙曲"; if (end() === "關掉") off = true; return {}; },
            isListenTogetherOff: (id: string) => off || id === "關著", getListenTogetherNow: () => title && { title, artist: "" },
            recordListenTogether: (who: string, song: { title: string }) => kept.push(`${who}：${song.title}`),
        });
        await go({ id: "聊", contactId: "周遠", ...session }, [], options).catch(() => { });
        return kept;
    };
    assert.deepEqual(await run({}), ["周遠：甲曲"]);
    assert.deepEqual(await run({}, { appTags: ["chat"] }), ["周遠：甲曲"]);
    assert.deepEqual([await run({}, { appTags: ["offline"] }), await run({ isGroup: true }), await run({ id: "關著" }), await run({}, {}, () => "關掉"), await run({}, {}, () => { throw new Error("斷線"); })], [[], [], [], [], []]);
});

test("背單字：背到一半換人陪，後來的人只算他陪的；沒換的照全部算，下一輪重新算", async () => {
    const first = newChar({ name: "周遠" }), second = newChar({ name: "林澄" });
    saveCharacters([{ ...loadCharacters()[0], id: first.id, name: "周遠" }, { ...loadCharacters()[0], id: second.id, name: "林澄" }]);
    const asked: unknown[] = []; setModel(() => "很棒。");
    const word = (name: string) => ({ ...vocab.newWord(name, "義"), id: `id_${name}` });
    const size = vocab.VOCAB_SESSION_SIZE;
    vocab.saveVocab(Array.from({ length: size + 2 }, (_, i) => word(`w${i}`)) as vocab.VocabWord[]);
    const app = mountFile("components/vocab/vocab-app.tsx", "VocabApp", {
        "@/lib/vocab": { ...vocab, sayVocabCheer: (...args: [string, number, number]) => { asked.push(args); return vocab.sayVocabCheer(...args); } },
        "@/lib/vocab-speech": speech, "@/lib/gone": gone, "@/lib/kv-db": kv, "@/lib/character-storage": { loadCharacters }, "@/lib/future-letters": { localDateString },
        "@/lib/character-view": { visibleCharacters: (_: string, list: unknown[]) => list }, "@/lib/recent-character": { pickDefaultCharacterId: () => first.id },
    }, { window: Object.assign(new EventTarget(), { matchMedia: () => ({ matches: true }), setTimeout, clearTimeout }), document: Object.assign(new EventTarget(), { querySelector: () => null, hidden: false }) });
    type El = { type: unknown; key?: string; props: Record<string, any> };
    const walk = (x: any): El[] => Array.isArray(x) ? x.flatMap(walk) : x?.props ? [x, ...walk(x.props.children), ...walk(x.props.rightAction), ...walk(x.props.footer)] : [];
    const all = () => { app.render(); return walk(app.render()[0]); };
    const press = (label: string) => all().find(n => n.type === "button" && [n.props.children].flat().includes(label))!.props.onClick();
    const pick = (name: string) => {
        all().find(n => n.props.className === "vb-companion")!.props.onClick();
        all().find(n => n.type === "button" && n.props["aria-pressed"] === false && walk(n.props.children).some(x => x.type === "span" && x.props.children === name))!.props.onClick();
    };
    all(); press("再練一次"); for (let i = 2; i < size; i++) press("記住了"); pick("林澄"); press("記住了");
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(asked, [[second.id, 1, 0]]);
    assert.match(loadChatMessages(second.sid).at(-1)!.content, /一起複習了 1 個單字/);
    assert.equal(loadChatMessages(first.sid).some(m => m.content.includes("一起複習")), false);
    asked.length = 0; all().find(n => n.props.className === "vb-pill is-main")!.props.onClick();
    press("再練一次"); press("記住了"); await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(asked, [[second.id, 2, 1]]);
});
