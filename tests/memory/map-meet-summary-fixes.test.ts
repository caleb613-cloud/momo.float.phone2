// 冒險：只能隔著手機的設定句不帶給主持人；回到存檔點走別條路、刪世界時，舊的冒險總結跟著清掉
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as e from "../../lib/map-rpg-engine";
import * as db from "../../lib/map-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadApiConfigs } from "../../lib/settings-storage";
import type { GameSave, MapWorld } from "../../lib/map-types";

const api = () => loadApiConfigs()[0];
let last = "";
const inner = globalThis.fetch;
globalThis.fetch = (async (url: string, init: { body: string }) => {
    last = (JSON.parse(init.body).messages as { content: string }[]).map(m => m.content).join("\n");
    return inner(url, init);
}) as typeof fetch;
const ctx = (more: Partial<e.DMContext>) => ({ worldLore: "老村", currentLocation: "城", eventType: "talk", eventBrief: "", companionNames: [], recentJournal: [], keyChoices: [], gameTime: "清晨", playerName: "小滿", ...more }) as e.DMContext;

async function kept(sentences: string[]): Promise<string[]> {
    newChar();
    const base = loadCharacters()[0];
    setModel(() => '{"narration":"燈亮了。","choices":["推門"]}');
    const out: string[] = [];
    for (const sentence of sentences) {
        saveCharacters([{ ...base, briefPersona: `${sentence}。` }]);
        await e.dmScene(ctx({ companionNames: [base.name], companionIds: [base.id] }), api());
        if (last.includes(sentence)) out.push(sentence);
    }
    return out;
}

test("只能隔著手機、見不到面的設定句不帶", async () => {
    assert.deepEqual(await kept([
        "他是手機另一頭的人", "他只存在於她的手機", "用訊息跟她談戀愛", "她的手機是他唯一的窗口",
        "他活在螢幕裡", "手機裡的他總是秒回", "他住在小滿的手機裡", "兩人僅靠簡訊維繫", "唯一的聯絡方式是手機",
        "他只能在聊天室陪她", "靠訊息和小滿交往", "他透過螢幕看著你，陪著你", "小滿只能透過手機找到他",
        "螢幕另一端的戀人", "他和她靠傳訊息認識彼此", "他們從未見過面", "兩人隔著螢幕相愛", "訊息是他們僅有的交集",
        "他只活在通訊軟體裡", "他只在手機上出現", "兩人只透過手機聯絡",
    ]), []);
});

test("職業、習慣、一般提到手機的句子照帶", async () => {
    const plain = [
        "手機維修技師", "他在手機行當店長", "住在手機行樓上", "手機公司的工程師", "只修老式手機的師傅",
        "手機裡存滿貓咪照片", "他的手機從不離身", "忙的時候會傳訊息給她", "透過手機接案維生", "用手機拍下路邊的花",
        "訊息總是回得很慢", "討厭講電話", "只有手機殼是紅色的", "唯一的嗜好是拆手機", "靠賣二手手機養活自己",
        "手機遊戲企劃，喜歡和同事聊天", "螢幕保護貼貼得很好", "喜歡研究通訊軟體的加密", "活在當下，不愛滑手機",
    ];
    assert.deepEqual(await kept(plain), plain);
});

// ── 總結 ──

const entry = (id: string, text: string) => ({ id, timestamp: "第1天 · 清晨", realTime: new Date().toISOString(), locationName: "城", text, type: "discovery" as const });
let n = 0;
function world(steps: string[]) {
    const id = `w_${++n}`;
    db.saveMapWorld({ id, skeleton: {}, renderedMap: {}, createdAt: "", updatedAt: new Date().toISOString() } as unknown as MapWorld);
    const c = newChar();
    let save: GameSave = db.addAgentToSave(db.createInitialSave(id, "l1_0"), c.id, "");
    save = { ...save, id: `s_${n}`, journal: steps.map((t, i) => entry(`j_${n}_${i}`, t)) };
    db.saveGame(save);
    return { id, save, char: c.id };
}
const step = (save: GameSave, text: string) => {
    const next = { ...save, journal: [...save.journal, entry(`j_new_${++n}`, text)] };
    db.saveGame(next);
    return next;
};
const rewind = (save: GameSave, length: number) => {
    const cp = JSON.parse(JSON.stringify({ ...save, journal: save.journal.slice(0, length) })) as GameSave;
    db.saveGame(cp);
    return cp;
};
const summarize = async (save: GameSave, text: string) => { setModel(() => text); await e.generateAdventureSummary(save, "城", api()); };
const text = (id: string) => db.loadAdventureSummary(id)?.text ?? null;
const shown = (char: string) => db.loadMapProjectionEntries(char).map(p => p.content).join("\n");

test("讀檔只看不清；走上別條路才清掉被捨棄那段的總結，別的世界不動", async () => {
    const other = world(["出發", "進森林"]);
    await summarize(other.save, "別的世界的事");
    const a = world(["出發", "到碼頭", "上船"]);
    await summarize(a.save, "上船了");
    const back = rewind(a.save, 2);
    assert.equal(text(a.id), "上船了", "只讀檔不清");
    db.saveGame({ ...back, hp: 90 });
    assert.equal(text(a.id), "上船了", "沒有新的一輪不清");
    assert.equal(e.hasUnsummarizedJournal(back), false, "只看一眼不重寫");
    const walked = step(back, "拒絕上船");
    assert.equal(text(a.id), null);
    assert.equal(shown(a.char), "");
    assert.equal(e.hasUnsummarizedJournal(walked), true);
    assert.equal(e.shouldAutoSummarize(walked), false, "清掉不會讓自動總結馬上多打一次");
    assert.equal(text(other.id), "別的世界的事");
    assert.match(shown(other.char), /別的世界的事/);
    await summarize(walked, "沒上船");
    assert.equal(text(a.id), "沒上船");
});

test("存檔點之前寫的總結不動", async () => {
    const a = world(["出發", "到碼頭"]);
    await summarize(a.save, "到了碼頭");
    const later = step(a.save, "上船");
    step(rewind(later, 2), "拒絕上船");
    assert.equal(text(a.id), "到了碼頭");
});

test("舊資料的總結沒有記號也認得出來", async () => {
    const a = world(["出發", "到碼頭", "上船"]);
    db.saveAdventureSummary(a.id, { text: "舊總結", timestamp: new Date(Date.now() + 1).toISOString(), journalCount: 3 });
    const back = rewind(a.save, 2);
    assert.equal(text(a.id), "舊總結");
    await new Promise(r => setTimeout(r, 5));
    step(back, "拒絕上船");
    assert.equal(text(a.id), null);
});

test("同一個世界另一份存檔回頭走，不清這份寫的總結", async () => {
    const a = world(["出發", "到碼頭", "上船"]);
    const second: GameSave = { ...a.save, id: `${a.save.id}_b`, journal: [entry("b0", "出發"), entry("b1", "進城"), entry("b2", "買地圖")] };
    db.saveGame(second);
    await summarize(a.save, "上船了");
    step(rewind(second, 1), "回家");
    assert.equal(text(a.id), "上船了");
});

test("總結寫到一半回到存檔點：走了別條路就不存，只看一眼則存著、走了才清", async () => {
    for (const walkFirst of [true, false]) {
        const a = world(["出發", "到碼頭", "上船"]);
        let back = a.save;
        setModel(() => {
            back = rewind(a.save, 2);
            if (walkFirst) back = step(back, "拒絕上船");
            return "上船了";
        });
        const pending = e.generateAdventureSummary(a.save, "城", api());
        if (walkFirst) await assert.rejects(pending, /路線/);
        else await pending;
        assert.equal(text(a.id), walkFirst ? null : "上船了");
        if (!walkFirst) { step(back, "拒絕上船"); assert.equal(text(a.id), null); }
    }
});

test("條數沒變就換了路線：舊總結清掉，離開時照樣會重寫", async () => {
    const a = world(["出發", "上船"]);
    await summarize(a.save, "上船了");
    const edited = { ...a.save, journal: [a.save.journal[0], entry("j_other", "拒絕上船")] };
    db.saveGame(edited);
    assert.equal(text(a.id), null);
    assert.equal(e.hasUnsummarizedJournal(edited), true);
});

test("刪世界清掉它的總結，別的世界留著", async () => {
    const a = world(["出發"]);
    const b = world(["出發"]);
    await summarize(a.save, "甲的事");
    await summarize(b.save, "乙的事");
    // 測試環境沒有 IndexedDB，清資料庫那一步會丟錯
    try { db.deleteMapWorld(a.id); } catch { /* 只看總結 */ }
    assert.equal(db.loadAdventureSummary(a.id), null);
    assert.equal(db.loadStoredSummary?.(a.id) ?? null, null);
    assert.equal(text(b.id), "乙的事");
});
