// 她點名的詞：線上、長文、短句的規則都有；改過內建文風、存著上一版的人也收得到；我們自己的提示詞不帶這些詞
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { TONE_RULE } from "../../lib/tone-rule-text";
import { MORE_MAINLAND_WORDS, WORN_WORDS } from "../../lib/worn-words";
import { CALL_TALK_RULES, CALL_TURN_LINES, CHAT_TALK_RULES, CHAT_TURN_LINES, LONG_TURN_LINES, SHORT_TALK_RULE } from "../../lib/writing-habits";

test("每一份規則都有，寫明前面說過也停用", () => {
    for (const text of [CHAT_TALK_RULES, CALL_TALK_RULES, CHAT_TURN_LINES.join(), CALL_TURN_LINES.join(), LONG_TURN_LINES.join(), SHORT_TALK_RULE]) assert.ok(text.includes(WORN_WORDS), text.slice(0, 30));
    assert.ok(TONE_RULE.includes(MORE_MAINLAND_WORDS)); assert.match(TONE_RULE, /角色自己前面說過的也算[\s\S]*前文出現過也停用/);
    const prose = readFileSync("lib/house-prose.ts", "utf8");
    assert.match(prose, /敘述、內心、對白都一樣：\$\{WORN_WORDS\}/);
    assert.match(prose, /搞、倍兒。", COMMON_LINES\.mainland \+ "\\n" \+ COMMON_LINES\.worn/, "存著上一版那行的人");
});

test("詞只寫在詞表，提示詞和介面不自己用", () => {
    const words = `${WORN_WORDS}、${MORE_MAINLAND_WORDS}`.split("、");
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(item => item.isDirectory() ? walk(`${dir}/${item.name}`) : /\.tsx?$/.test(item.name) ? [`${dir}/${item.name}`] : []);
    const used = [...walk("lib"), ...walk("components")].filter(file => file !== "lib/worn-words.ts" && words.some(word => readFileSync(file, "utf8").includes(word)));
    assert.deepEqual(used, []);
});
