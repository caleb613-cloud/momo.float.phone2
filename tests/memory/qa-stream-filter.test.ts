// 工坊：工具指令不露在畫面上（包在 ``` 裡也一樣），寫到一半被截斷要認得出來才會自動接著寫
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { createQaStreamFilter, hasTruncatedDirective } from "../../lib/qa-agent-engine";

const CALL = '[執行動作:寫入({"type":"game","name":"猜拳","content":"const a=KEYS[Math.floor(Math.random()*3)];\\n```js\\n```"})]';
const CALL2 = '[執行動作:釋出({"type":"game","name":"猜拳"})]';

async function shown(text: string, size: number): Promise<string> {
    let out = "";
    const filter = createQaStreamFilter(t => { out += t; });
    for (let i = 0; i < text.length; i += size) await filter.push(text.slice(i, i + size));
    await filter.flush();
    return out;
}
async function every(text: string, expected: string) {
    for (const size of [1, 2, 3, 7, 20, 37, 5000]) assert.equal((await shown(text, size)).replace(/\n{2,}/g, "\n").trim(), expected, `一次 ${size} 字`);
}

test("指令包在 ``` 裡：框跟指令一起藏", async () => {
    await every(`我來做。\n\n\`\`\`json\n${CALL}\n${CALL2}\n\`\`\`\n\n好了。`, "我來做。\n好了。");
    await every(`\`\`\`\n${CALL2}\n\`\`\``, "");
    await every(`我來做。\n\`\`\`json\n${CALL.slice(0, 60)}`, "我來做。");
});

test("真正的程式碼框照樣顯示，後面接指令也不會少一個收尾", async () => {
    await every(`看這段：\n\`\`\`ts\nconst a = b[0];\n\`\`\`\n${CALL2}`, "看這段：\n```ts\nconst a = b[0];\n```");
    await every("用 `npm i` 裝好，\n```\nnpm run dev\n```\n就好", "用 `npm i` 裝好，\n```\nnpm run dev\n```\n就好");
    await every(`沒有框${CALL2}也一樣`, "沒有框也一樣");
    await every(`\`\`\`\n${CALL2}\n其他說明\n\`\`\``, "```\n其他說明\n```");
});

test("寫到一半就斷：程式碼裡有 )] 也認得出來", () => {
    const cut = CALL.slice(0, CALL.indexOf("];") + 2);
    assert.ok(cut.includes(")]"));
    assert.equal(hasTruncatedDirective(`我來做。\n${cut}`), true);
    assert.equal(hasTruncatedDirective(`${CALL2}\n${cut}`), true);
    assert.equal(hasTruncatedDirective(`我來做。\n${CALL}\n${CALL2}`), false);
    assert.equal(hasTruncatedDirective("一般回答，沒有指令。"), false);
});
