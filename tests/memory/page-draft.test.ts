// 打到一半的內容：離開畫面再回來還在；每本作品、每條劇情各記各的；送出（清空）後不留。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { readPageDraft, usePageDraft, writePageDraft } from "../../lib/use-page-draft";

const NONE: string[] = [];

test("草稿：各記各的，清空後不留", () => {
    writePageDraft("cocreate:a", "寫到一半");
    writePageDraft("vn:a:0:pending", ["先排好的一句"]);
    assert.equal(readPageDraft<string>("cocreate:a", ""), "寫到一半");
    assert.equal(readPageDraft<string>("cocreate:b", ""), "", "換一本作品不會帶過去");
    assert.deepEqual(readPageDraft("vn:a:0:pending", NONE), ["先排好的一句"]);
    writePageDraft("cocreate:a", "");
    writePageDraft("vn:a:0:pending", []);
    assert.equal(readPageDraft<string>("cocreate:a", ""), "");
    assert.equal(readPageDraft("vn:a:0:pending", NONE), NONE);
});

test("草稿：輸入區重新掛載時直接帶回原本的字", () => {
    writePageDraft("story:s1", "我把傘收起來");
    const Box = ({ id }: { id: string }) => {
        const [value] = usePageDraft<string>(`story:${id}`, "");
        return createElement("p", null, value);
    };
    assert.match(renderToString(createElement(Box, { id: "s1" })), /我把傘收起來/);
    assert.doesNotMatch(renderToString(createElement(Box, { id: "s2" })), /我把傘收起來/);
    writePageDraft("story:s1", "");
});

test("草稿：App 退到背景時存一份，重新打開放回來一次；回到畫面就拿掉，送出過的不會再跑回來", async () => {
    const saved = new Map<string, string>(), on: Record<string, () => void> = {};
    const before = { window: (globalThis as any).window, document: (globalThis as any).document };
    const doc = { visibilityState: "visible", addEventListener: (name: string, run: () => void) => { on[name] = run; } };
    (globalThis as any).document = doc;
    (globalThis as any).window = {
        addEventListener: (name: string, run: () => void) => { on[name] = run; },
        localStorage: { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => { saved.set(k, v); }, removeItem: (k: string) => { saved.delete(k); } },
    };
    const file = require.resolve("../../lib/use-page-draft");
    const open = () => { delete require.cache[file]; return require(file) as typeof import("../../lib/use-page-draft"); };
    const go = (state: string) => { doc.visibilityState = state; on.visibilitychange(); };
    try {
        let app = open();
        app.writePageDraft("story:s1", "我把傘收起來");
        app.writePageDraft("vn:a:0:pending", ["先排好的一句"]);
        go("hidden");
        assert.ok(saved.has(app.PAGE_DRAFTS_KEY));
        app = open(); // 被收掉後重開
        assert.equal(app.readPageDraft<string>("story:s1", ""), "我把傘收起來");
        assert.deepEqual(app.readPageDraft("vn:a:0:pending", NONE), ["先排好的一句"]);
        assert.equal(saved.size, 0, "拿回來就不留第二份");
        go("hidden"); go("visible");
        assert.equal(saved.size, 0, "回到畫面就拿掉");
        app.writePageDraft("story:s1", ""); app.writePageDraft("vn:a:0:pending", []);
        go("hidden");
        assert.equal(open().readPageDraft<string>("story:s1", ""), "", "送出過的不會回來");
        saved.set(app.PAGE_DRAFTS_KEY, JSON.stringify({ at: Date.now() - 8 * 86_400_000, items: { "story:s1": "太久以前" } }));
        assert.equal(open().readPageDraft<string>("story:s1", ""), "", "超過七天的不放回來");
        saved.set(app.PAGE_DRAFTS_KEY, "{壞掉");
        assert.equal(open().readPageDraft<string>("story:s1", ""), "");
        saved.set(app.PAGE_DRAFTS_KEY, JSON.stringify({ at: Date.now(), items: { "slow-letter:a": "慢慢寫" } }));
        app = open();
        assert.equal(app.takePageDraft("slow-letter:a"), "慢慢寫");
        assert.equal(app.takePageDraft("slow-letter:a"), "");
    } finally {
        delete require.cache[file];
        Object.assign(globalThis, before);
    }
});

test("時光信：寫到一半的慢信交給退到背景時存；重開後放回信紙", async () => {
    await import("../../lib/his-letters"); // 先載它：兩個檔互相引用
    const { mountFile } = await import("./helpers/mount-file");
    const kept = new Map([["slow-letter:a", "慢慢寫給你"]]), watched = new Map<string, string>();
    const page = mountFile("components/letters/letter-write.tsx", "LetterWrite", {
        "@/lib/future-letters": await import("../../lib/future-letters"), "@/lib/generation-journal": { takeRecoveredInput: () => "", giveBackInput: () => {} },
        "@/lib/generation-runs": await import("../../lib/generation-runs"), "@/lib/use-generation-running": { useGenerationRunning: () => false, useGenerationFailure: () => {} },
        "@/lib/use-page-draft": { useDraftOnHide: (key: string, text: string) => { watched.set(key, text); }, takePageDraft: (key: string) => { const text = kept.get(key) ?? ""; kept.delete(key); return text; } },
        "./his-letters-toggle": { HisLetterDays: () => null, HisLettersToggle: () => null },
    });
    const draw = () => page.render({ characterId: "a", name: "周遠", onSealed: () => {} });
    draw();
    assert.equal(draw().find(node => node.type === "textarea")!.props.value, "慢慢寫給你");
    assert.equal(watched.get("slow-letter:a"), "慢慢寫給你");
});
