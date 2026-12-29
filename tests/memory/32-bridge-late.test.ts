// 現實橋：雲端跑過、補做完卻沒回報到就關掉的，再送來不重做；離線動作的說明不再 40 字就切。
import "./helpers/env";
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as store from "../../lib/reality-bridge/storage";
import { applyServerBridgeEntry } from "../../lib/reality-bridge/engine";
import { loadMemoryEntries } from "../../lib/memory-storage";
import { loadCustomAppTimelineEntries } from "../../lib/custom-app-storage";
import { loadOwnerCalendarPlans } from "../../lib/calendar-storage";
import { readFileSync } from "node:fs";
import ts from "typescript";

/* eslint-disable @typescript-eslint/no-explicit-any */
const at = () => new Date().toISOString();
const rule = (id: string, characterId: string): any => ({
    id, name: "收行程", matchType: "約會", enabled: true, createdAt: at(), process: { mode: "raw" },
    actions: { memory: { characterId, type: "long_term" }, timeline: { characterId }, calendar: { durationMinutes: 15 } },
});
const plans = (title: string) => loadOwnerCalendarPlans("user", "self").flatMap(week => week.items).filter(item => item.title === title).length;

test("同一筆、同一條聯動再送來：記憶、時間軸、日曆、接收紀錄都只有一份；另一條聯動和另一筆照做", async () => {
    const { id } = newChar();
    store.saveBridgeRules([rule("r1", id), rule("r2", id)]);
    const day1 = new Date(Date.now() - 86_400_000).toISOString();
    const send = (item: string, ruleId = "r1", when = day1) => applyServerBridgeEntry({ item: { id: item, type: "約會", payload: "看電影", createdAt: when }, executed: true, ruleId, ranAt: when } as any);
    const seen = async () => [(await loadMemoryEntries(id)).length, loadCustomAppTimelineEntries(id).length, plans("看電影"), store.loadBridgeFeed().length];
    await send("a");
    const once = await seen();
    assert.ok(once.every(n => n >= 1));
    await send("a");
    assert.deepEqual(await seen(), once);
    await send("a", "r2");
    assert.equal(store.loadBridgeFeed().length, 2);
    await send("b");
    assert.equal(store.loadBridgeFeed().length, 3);
    // 每天用同一個檔名送來的：隔天那筆是新的，照做
    const before = await seen();
    await send("a", "r1", at());
    const after = await seen();
    assert.ok(after[1] > before[1] && after[3] === 4, "同名、時間不同照做");
});

test("離線動作的說明：40 字後面寫的條件也帶得到", async () => {
    const shortcut = { id: "s", name: "提醒", shortcutName: "提醒", enabled: true, deliveryMode: "email", description: "字".repeat(60) + "僅限假日" };
    const js = ts.transpileModule(readFileSync("lib/offline-shortcut-capability.ts", "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText + "\navailableActions=()=>[action];describeActionParameters=()=>'';";
    const out: any = {};
    Function("exports", "require", "action", js)(out, () => ({}), shortcut);
    const messages: any[] = [];
    out.maybeAppendShortcutCapability(messages, { continuationAvailable: true });
    assert.match(messages[0].content, /僅限假日/);
});
