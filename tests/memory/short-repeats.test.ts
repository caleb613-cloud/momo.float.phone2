// 兩、三個字的詞講太多次要自動抓得到；不靠列詞表。用幾段正常長度的正文跑，也看有沒有誤抓
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tiredWordLine, tiredWords } from "../../lib/rested-topics";
import { repeatedShortWords } from "../../lib/short-repeats";
import { collectUsedPhrases, usedPhrasesNote, USED_PHRASES_MAX_CHARS } from "../../lib/story-continuity";

const { tics, plain } = JSON.parse(readFileSync(new URL("./fixtures/repeat-samples.json", import.meta.url), "utf8")) as { tics: string[]; plain: string[] };
/** 名字在正式路徑會先換成記號 */
const nameless = (texts: string[]) => texts.map(text => text.replace(/周遠|小晴/g, "\u0001"));
const names = { char: "周遠", user: "小晴" };

test("正文：三個字的兩段、兩個字的三段就抓到，寫進最後的提醒；總長度上限不變", () => {
    assert.ok(collectUsedPhrases({ texts: tics.slice(0, 2), names }).phrases.includes("佔便宜"));
    const { phrases } = collectUsedPhrases({ texts: tics.slice(0, 3), names });
    for (const word of ["盤算", "佔便宜", "實打實"]) assert.ok(phrases.includes(word), `${word}：${phrases.join("、")}`);
    assert.ok(phrases.length <= 14);
    const note = usedPhrasesNote({ texts: tics, names }); assert.match(note, /盤算/); assert.ok(note.length <= USED_PHRASES_MAX_CHARS);
});

test("平常的正文、場上的東西和地方不列；她自己寫的、角色卡裡的不列", () => {
    for (let n = 2; n <= plain.length; n++) assert.deepEqual(repeatedShortWords(nameless(plain.slice(0, n))), [], `前 ${n} 段`);
    assert.ok(!repeatedShortWords(nameless(tics)).some(word => /渡口|船票|椅子/.test(word)));
    assert.ok(!collectUsedPhrases({ texts: tics, names, userTexts: ["你又在盤算什麼"] }).phrases.includes("盤算"));
    assert.ok(!collectUsedPhrases({ texts: tics, names, persona: "凡事先盤算。" }).phrases.includes("盤算"));
});

test("隔了幾段沒再出現就可以再用", () => {
    assert.deepEqual(repeatedShortWords(nameless([...tics.slice(0, 3), ...plain, "他關燈。"])), []);
});

test("斷詞切成半截也認得，不把半截列進去", () => {
    assert.deepEqual(repeatedShortWords(["他盤算了很久。", "這點盤算她看穿了。", "他在心裡盤算著。"]), ["盤算"]);
    assert.deepEqual(repeatedShortWords(["他說會抽屜鎖好。", "又去看抽屜鎖著沒。", "抽屜鎖得很緊。"]).filter(word => word === "屜鎖"), []);
});

test("聊天：講三輪就請他換說法；她也在說的、聊著的事不算", () => {
    let at = 0; const line = (role: "user" | "assistant", content: string) => ({ role, content, createdAt: new Date(at += 60_000).toISOString() }) as never;
    const talk = (...his: string[]) => his.flatMap(text => [line("user", "嗯"), line("assistant", text)]);
    const history = talk("我在盤算週末去哪", "你又想佔便宜", "被妳看穿我的盤算了", "少佔便宜", "先盤算一下預算");
    assert.deepEqual(tiredWords(history, []).sort(), ["佔便宜", "盤算"].sort());
    assert.deepEqual(tiredWords([...history, line("user", "你在盤算什麼")], []), ["佔便宜"]);
    assert.match(tiredWordLine(["盤算"])[0], /「盤算」你最近用過好幾次，這次換別的說法。/); assert.deepEqual(tiredWordLine([]), []);
    assert.deepEqual(tiredWords(talk("在幹嘛", "剛下班，路上塞爆", "妳吃了沒", "我買了滷味，記得加辣", "滷味還有剩，給妳留著"), []), []);
});
