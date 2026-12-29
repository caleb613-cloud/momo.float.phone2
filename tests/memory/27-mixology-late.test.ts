// 局中換面具、改面具上的名字：下一次生成起，稱呼跟「名字」那行一致（假 API）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as e from "../../lib/mixology/engine";
import * as db from "../../lib/mixology/storage";

/* eslint-disable @typescript-eslint/no-explicit-any */
let calls: string[] = [];
(globalThis as { fetch: unknown }).fetch = async (_url: unknown, init: { body: string }) => {
    calls.push(String(init.body));
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "好啊" } }] })}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
};
const noop = () => undefined;
const get = (id: string) => db.getMixSession(id)!;
const persona = (id: string, userName: string | undefined) => db.saveMixMaterial({ id, kind: "persona", name: id, userName, content: "{{user}}愛讀書", createdAt: 1 } as any);
const wear = (id: string, mask?: string) => db.saveMixSession({ ...get(id), recipe: { ...get(id).recipe, slots: { ...get(id).recipe.slots, persona: mask ? [{ materialId: mask }] : [] } } } as any);

function start(): string {
    newChar();
    calls = [];
    db.saveMixMaterial({ id: "c", kind: "character", name: "晴", charName: "晴", openings: ["{{user}}，坐"], createdAt: 1 } as any);
    persona("p1", "小滿");
    persona("p2", "小雨");
    persona("p3", undefined);
    return e.startMixSession({ id: "r", name: "杯", slots: { character: [{ materialId: "c" }], persona: [{ materialId: "p1" }] } } as any).id;
}

test("換面具後的下一次：人設裡的稱呼跟著換，寫過的話不動，只送一次", async () => {
    const id = start();
    await e.generateMixReply(id, "喝茶", undefined, undefined, noop);
    assert.match(calls[0], /小滿愛讀書/);
    wear(id, "p2");
    await e.generateMixReply(id, "再一杯", undefined, undefined, noop);
    assert.equal(calls.length, 2);
    assert.match(calls[1], /小雨愛讀書/);
    assert.doesNotMatch(calls[1], /小滿愛讀書/);
    assert.equal(get(id).userName, "小雨");
    assert.equal(get(id).turns[0].text, "小滿，坐");
});

test("重說也用現在的名字", async () => {
    const id = start();
    await e.generateMixReply(id, "喝茶", undefined, undefined, noop);
    persona("p1", "阿滿");
    await e.rerollMixReply(id, undefined, noop);
    assert.match(calls[1], /阿滿愛讀書/);
});

test("還沒開口就換面具：開場白跟著換", () => {
    const id = start();
    wear(id, "p2");
    assert.equal(e.refreshMixOpening(id)?.session.turns[0].text, "小雨，坐");
});

test("換成沒填名字的面具、拿掉面具：照舊用原本的名字", async () => {
    const id = start();
    for (const mask of ["p3", undefined]) {
        wear(id, mask);
        await e.generateMixReply(id, "喝茶", undefined, undefined, noop);
        assert.equal(get(id).userName, "小滿");
    }
});
