import assert from "node:assert/strict";
import { test } from "node:test";
import { simpleLLMCall } from "../../lib/api-helpers";
import { getApiLogs } from "../../lib/api-log-store";
import type { ApiConfig } from "../../lib/settings-types";

test("服務把金鑰寫在錯誤裡：回傳、呼叫紀錄和主控台都看不到", async () => {
    const KEY = "example-secret-key-123456";
    const g = globalThis as { window?: unknown }, oldFetch = globalThis.fetch, oldWarn = console.warn, oldWindow = g.window;
    const printed: string[] = [];
    g.window ??= globalThis;
    console.warn = (...args: unknown[]) => { printed.push(args.map(String).join(" ")); };
    try {
        for (const reply of [async () => new Response(`Incorrect API key provided: ${KEY}`, { status: 401 }), async () => { throw new Error(`bad https://api.example.com/v1?key=${KEY}`); }]) {
            globalThis.fetch = reply as typeof fetch;
            const result = await simpleLLMCall({ id: "x", name: "x", provider: "OpenAI", apiKey: KEY, baseUrl: "https://api.example.com/v1", defaultModel: "m" } as ApiConfig, [{ role: "user", content: "你好" }], { max_tokens: 5 });
            assert.equal(result.content, null);
            assert.ok(!JSON.stringify(result).includes(KEY));
        }
        assert.ok(printed.length >= 2 && !printed.join().includes(KEY));
        assert.ok(!JSON.stringify(getApiLogs()).includes(KEY));
    } finally {
        globalThis.fetch = oldFetch; console.warn = oldWarn;
        if (oldWindow === undefined) delete g.window;
    }
});

test("遮網址時不吃掉 JSON 裡跳脫引號前的反斜線，後面的說明照樣讀得到", async () => {
    const { withoutSecrets } = await import("../../lib/plain-error");
    const raw = JSON.stringify({ error: { message: 'see "https://api.test/v1/help?key=abcdefghijkl" for quota' } });
    assert.deepEqual(JSON.parse(withoutSecrets(raw)), { error: { message: 'see "api.test" for quota' } });
});

test("聊天和工坊把服務商的錯誤放進訊息前都先遮金鑰；判斷要不要改串流照舊看原文", async () => {
    const { readFileSync } = await import("node:fs");
    const chat = readFileSync("lib/chat-engine.ts", "utf8"), qa = readFileSync("lib/qa-agent-engine.ts", "utf8");
    assert.equal(chat.match(/withoutSecrets\(errorText, config\.apiKey\)/g)?.length, 4);
    assert.equal(qa.match(/withoutSecrets\(await response\.text\(\)/g)?.length, 3);
    assert.doesNotMatch(chat + qa, /\$\{errorText\}|\$\{await response\.text\(\)\}/);
    assert.equal(chat.match(/noteStreamRejected\([^\n]*, errorText\)/g)?.length, 2);
});
