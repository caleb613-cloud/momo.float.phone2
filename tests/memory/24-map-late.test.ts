// 冒險：刪除紀錄存不進去一次之後，別的分頁刪掉的世界照樣不回來，恢復後也不蓋掉別頁記的。
import "./helpers/env";
import * as chatApis from "../../lib/chat-api-configs";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import * as durable from "../../lib/durable-table";
import * as timeOrder from "../../lib/time-order";

/* eslint-disable @typescript-eslint/no-explicit-any */

test("同 NZ09、10 刪世界時空間不足：還看得到別頁刪的，兩邊刪的都記著", () => {
    const box = new Map<string, string>();
    let full = false;
    const localStorage = { getItem: (key: string) => box.get(key) ?? null, setItem: (key: string, value: string) => { if (full) throw new Error("滿了"); box.set(key, value); } };
    const table: any = { get: async () => undefined, put: async () => { }, bulkPut: async () => { }, bulkDelete: async () => { }, toArray: async () => [], delete: async () => { }, where: () => table, equals: () => table };
    const Dexie = class { worlds = table; saves = table; version() { return { stores() { } }; } table() { return table; } async transaction(...args: any[]) { return args.at(-1)(); } close() { } };
    const tab = (): any => mountFile("lib/map-storage.ts", "saveMapWorld", { dexie: { default: Dexie }, "./durable-table": durable, "./time-order": timeOrder }, { window: { localStorage } }).out;
    const a = tab(), b = tab();
    const world = (id: string) => ({ id, updatedAt: "2026-01-01T00:00:00.000Z" });
    for (const t of [a, b]) for (const id of ["1", "2", "3", "留"]) t.saveMapWorld(world(id));
    const ids = (t: any) => t.loadMapWorlds().map((w: any) => w.id).sort();

    full = true; a.deleteMapWorld("1");
    assert.deepEqual(ids(a), ["2", "3", "留"]);
    full = false; b.deleteMapWorld("2");
    assert.deepEqual(ids(a), ["3", "留"]);
    a.saveMapWorld(world("2"));
    assert.deepEqual(ids(a), ["3", "留"]);
    a.deleteMapWorld("3");
    assert.deepEqual(ids(b), ["留"]);
});

// ── 角色刪掉後的舊存檔：畫面寫「已不在的角色」，旁白不列他，存檔不動 ──

const GONE = "已不在的角色";

async function adventure(people: any[]) {
    const db = await import("../../lib/map-storage"), engine = await import("../../lib/map-rpg-engine");
    const id = db.generateWorldId();
    const regions = [{ id: "r1", geography: "plains", l2_nodes: [], l3_nodes: [] }];
    const skeleton: any = { world: { name: "霧鎮", lore: "森林" }, richRegions: regions, mapInput: { regions }, sideQuests: [], npcs: [], encounterPool: [], mainQuest: { id: "mq", title: "鎮魂", synopsis: "救人", stages: [{ locationHint: "石城", brief: "開門" }] } };
    const world: any = { id, skeleton, updatedAt: "2026-01-01T00:00:00.000Z", renderedMap: { l1Nodes: [{ id: "a", nameCn: "石城" }], l2Nodes: [], l3Nodes: [], edges: [] } };
    db.saveMapWorld(world);
    let save: any = db.createInitialSave(id, "a");
    for (const who of ["card_gone", "card_here"]) save = db.addAgentToSave(save, who, "");
    db.saveGame(save);
    const opened: any[] = [], judged: any[] = [], asked: string[] = [];
    const page: any = { setTimeout: () => 0, clearTimeout() { }, setInterval: () => 0, clearInterval() { } };
    const ui = mountFile("components/map/map-view.tsx", "MapView", {
        "@/lib/map-storage": db, "@/lib/map-round": await import("../../lib/map-round"), "@/lib/map-types": await import("../../lib/map-types"), "@/lib/generation-runs": await import("../../lib/generation-runs"),
        "@/lib/character-storage": { loadCharacters: () => people },
        "@/lib/app-styles": { appStyle: () => ({ id: "old" }) },
        "@/lib/use-page-draft": { usePageDraft: (_: string, empty: string) => [empty, () => { }] },
        "@/lib/chat-api-configs": chatApis,
        "@/lib/settings-storage": { resolveBinding: () => ({}), loadApiConfigs: () => [{ id: "api", apiKey: "stub" }], loadBindingConfig: () => ({}), resolveUserIdentity: () => ({ name: "小滿" }), resolveAuxiliaryApiConfig: () => null },
        "./map-text-stream": { ADVENTURE_THEMES: [{ name: "白" }] },
        "@/lib/map-rpg-engine": {
            ...engine, shouldTriggerEncounter: () => false, shouldAutoSummarize: () => false,
            expandEvent: async (ctx: any) => { opened.push(ctx); return { dialogues: [{ speaker: "narrator", text: "有腳步聲" }], choices: [{ label: "轉身" }] }; },
            resolveRound: async (ctx: any, said: any) => { judged.push({ ctx, said }); return { dialogues: [], choices: [], journalEntry: "已轉身" }; },
            companionDeclare: async (who: string) => { asked.push(who); return { speaker: people.find(p => p.id === who)?.name, speech: "好", action: "跟隨隊伍" }; },
        },
    }, { window: page, document: {}, ...page });
    const draw = () => ui.render({ world, save, onSaveUpdate: (next: any) => { save = next; }, onBack() { } });
    const text = (node: any): string => typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(text).join("") : node?.props ? text(node.props.children) : "";
    const wait = async () => { for (let i = 0; i < 6; i++) { draw(); await new Promise(done => setImmediate(done)); } draw(); };
    draw(); draw();
    return { db, engine, id, skeleton, draw, text, wait, opened, judged, asked, save: () => save, press: (label: string) => draw().find(n => n.type === "button" && text(n) === label)!.props.onClick() };
}
const here = { id: "card_here", name: "乙" }, back = { id: "card_gone", name: "甲" };

test("刪掉的同伴：名單和地圖寫「已不在的角色」，不露編號；存檔一字不改，救回來就恢復原名", async () => {
    const people: any[] = [here];
    const a = await adventure(people), before = JSON.stringify(a.db.loadSavesForWorld(a.id));
    const see = () => {
        a.draw().find(n => n.props["aria-label"] === "打開地圖")!.props.onClick();
        const map = a.draw().find(n => n.props.onNodeClick)!.props.people.map((p: any) => p.name);
        a.press("同伴");
        return { map, list: a.draw().filter(n => n.type === "h3").map(a.text), all: JSON.stringify(a.draw().filter(n => n.props.className === "adv-mate").map(a.text)) };
    };
    const gone = see();
    assert.deepEqual(gone.map, ["小滿", GONE, "乙"]);
    assert.deepEqual(gone.list, [GONE, "乙"]);
    assert.ok(!gone.all.includes("card_gone"));
    assert.equal(JSON.stringify(a.db.loadSavesForWorld(a.id)), before);
    assert.equal(a.save().agents.length, 2);
    // 救回來
    const again = await adventure([back, here]);
    again.draw().find(n => n.props["aria-label"] === "打開地圖")!.props.onClick(); again.press("同伴");
    assert.deepEqual(again.draw().filter(n => n.type === "h3").map(again.text), ["甲", "乙"]);
});

test("刪掉的同伴：開場和裁決都不列他、不等他回話，沒刪的照舊；一輪過後他還在存檔裡", async () => {
    const a = await adventure([here]);
    a.press("主線：鎮魂"); await a.wait();
    assert.deepEqual([a.opened[0].companionNames, a.opened[0].companionIds, a.opened[0].partyStatus.companions.map((c: any) => c.name)], [["乙"], ["card_here"], ["乙"]]);
    a.draw().find(n => n.props["data-missing"] !== undefined)!.props.onClick(); await a.wait();
    assert.deepEqual(a.asked, ["card_here"]);
    const { ctx, said } = a.judged[0];
    assert.deepEqual([ctx.companionNames, ctx.partyStatus.companions.map((c: any) => c.name), said.map((d: any) => d.speaker)], [["乙"], ["乙"], ["小滿", "乙"]]);
    assert.ok(!JSON.stringify([ctx, said]).includes("card_gone"));
    assert.ok(!JSON.stringify([ctx, said]).includes(GONE));
    assert.deepEqual(a.save().agents.map((agent: any) => agent.characterId), ["card_gone", "card_here"]);
});

test("刪掉的同伴：重開後補寫的結局也不列他", async () => {
    const a = await adventure([here]);
    const ctx = a.engine.rebuildEndingContext(a.save(), a.skeleton, { nameOf: id => id === "card_here" ? "乙" : a.engine.GONE_COMPANION, playerName: "小滿", currentLocation: "石城" });
    assert.deepEqual([ctx.companionNames, ctx.companionIds, ctx.partyStatus!.companions.length], [["乙"], ["card_here"], 1]);
});
