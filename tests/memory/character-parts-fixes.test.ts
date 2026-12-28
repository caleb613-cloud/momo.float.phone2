// 角色的幾個小地方：刪角色的收尾、版本備份、語言上限、看板取景、首字、編號、筆跡字型、匯出結果
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { mount, tick } from "./helpers/mini-mount";
import { removeCharacterFromGroupSession } from "../../lib/character-chat-cleanup";
import { presenceIn } from "../../lib/group-membership";
import { kvSet } from "../../lib/kv-db";
import { backupCharacterVersion, loadCharacterVersions, switchCharacterVersion } from "../../lib/character-version-storage";
import { loadCharLanguage, saveCharLanguage } from "../../lib/char-language";
import { clearDeletedCharacterRules } from "../../lib/character-delete-links";
import { isPhotoInView, openingBoardView } from "../../lib/character-board-view";
import { characterFileCode, createCharacter, exportCharacterAsJson } from "../../lib/character-storage";
import { downloadFile } from "../../lib/download-utils";

/* eslint-disable @typescript-eslint/no-explicit-any */
const make = (name = "甲") => createCharacter({ name, persona: "設定", avatar: null });
/** 換掉外部模組跑一支 lib */
function load(path: string, imports: Record<string, any>, env: Record<string, any>) {
    const js = ts.transpileModule(readFileSync(path, "utf8"), { fileName: path, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const out: any = {};
    Function("exports", "require", ...Object.keys(env), js)(out, (id: string) => imports[id] ?? {}, ...Object.values(env));
    return out;
}

test("刪掉群成員：刪除那刻起不在場，之前在場的照舊，別人不受影響", () => {
    const joined: any = { isGroup: true, participantIds: ["a", "b"], memberChanges: [{ id: "a", type: "join", at: "2024-02-01T00:00:00Z" }] };
    const old: any = { isGroup: true, participantIds: ["a", "b"] };
    for (const group of [joined, old]) {
        const gone = removeCharacterFromGroupSession(group, "a");
        const present = presenceIn(gone, [], "a", "甲");
        assert.equal(present("2024-03-01T00:00:00Z"), true);
        assert.equal(present("2099-01-01T00:00:00Z"), false);
        assert.equal(presenceIn(gone, [], "b", "乙")("2099-01-01T00:00:00Z"), true);
    }
    assert.equal(presenceIn(removeCharacterFromGroupSession(joined, "a"), [], "a", "甲")("2024-01-01T00:00:00Z"), false, "加入前本來就不在");
    assert.equal(removeCharacterFromGroupSession(joined, "c"), joined, "不在群裡的不記");
});

const versions = (id: string, at: (i: number) => string) => kvSet("ai_phone_character_versions_v1", JSON.stringify({
    [id]: { currentVersion: 31, versions: Array.from({ length: 30 }, (_, i) => ({ id: `v${i + 1}`, characterId: id, createdAt: at(i), version: i + 1, data: {} })) },
}));

test("版本滿了：時鐘調回過也留得住剛備份的那份；平常照舊丟最舊的", () => {
    const c = make();
    versions(c.id, () => "2099-01-01T00:00:00Z");
    assert.equal(backupCharacterVersion(c, "manual"), 32);
    assert.equal(loadCharacterVersions(c.id).length, 30);
    assert.ok(loadCharacterVersions(c.id).some(item => item.version === 31));

    versions(c.id, () => "2099-01-01T00:00:00Z");
    switchCharacterVersion(c, loadCharacterVersions(c.id)[0]);
    assert.ok(loadCharacterVersions(c.id).some(item => item.version === 31), "切換前保留的那份也一樣");

    versions(c.id, i => new Date(Date.UTC(2024, 0, i + 1)).toISOString());
    backupCharacterVersion(c, "manual");
    assert.deepEqual(loadCharacterVersions(c.id).map(item => item.version), [31, ...Array.from({ length: 29 }, (_, i) => 30 - i)]);
});

test("版本時間相同時新版本在上；時間不同照時間", () => {
    const c = make();
    const save = (list: Array<[number, string]>) => kvSet("ai_phone_character_versions_v1", JSON.stringify({ [c.id]: { currentVersion: 3, versions: list.map(([version, createdAt]) => ({ version, createdAt })) } }));
    const order = () => loadCharacterVersions(c.id).map(item => item.version);
    save([[1, "2024-01-01"], [2, "2024-01-01"]]);
    assert.deepEqual(order(), [2, 1]);
    save([[2, "2024-01-01"], [1, "2024-01-02"]]);
    assert.deepEqual(order(), [1, 2]);
});

test("語言上限不切開表情；一般設定照舊", () => {
    saveCharLanguage("lang1", "a".repeat(39) + "🍎");
    assert.equal(loadCharLanguage("lang1"), "a".repeat(39));
    saveCharLanguage("lang1", " 日本語 ");
    assert.equal(loadCharLanguage("lang1"), "日本語");
});

test("刪角色一起清掉他的語言設定，別人的留著", () => {
    const { id } = newChar();
    saveCharLanguage(id, "日本語");
    saveCharLanguage("other", "English");
    clearDeletedCharacterRules(id);
    assert.equal(loadCharLanguage(id), "");
    assert.equal(loadCharLanguage("other"), "English");
});

test("矮畫面自動取景不被工具列擋住；大畫面照舊", () => {
    const point = { x: 10, y: 10 };
    const small = { width: 410, height: 281 };
    assert.ok(isPhotoInView(small, openingBoardView(small, [point]), point));
    assert.deepEqual(openingBoardView({ width: 402, height: 640 }, [point]), { x: 201 - 95, y: 272 - 145, zoom: 1 });
});

test("首頁沒頭像時取完整的第一個字", () => {
    const render = mount("components/character/character-home.tsx", "Portrait", {});
    const initial = (name: string) => render({ char: { name, avatar: null } }).find(node => node.type === "b")!.props.children;
    assert.equal(initial("👩🏽‍🎓小明"), "👩🏽‍🎓");
    assert.equal(initial(" 小明"), "小");
    assert.equal(initial("abc"), "A");
    assert.equal(initial("  "), "?");
});

test("檔案編號：同一人固定，同時建立的兩人不同", () => {
    const a = characterFileCode("char_1700000000000_aaaaa");
    assert.match(a, /^CHAR_[0-9A-Z]{6}$/);
    assert.equal(characterFileCode("char_1700000000000_aaaaa"), a);
    assert.notEqual(characterFileCode("char_1700000000000_aaaab"), a);
});

test("字型讀失敗下次會重試，一直失敗不會每次重打；讀到就只讀一次", async () => {
    const font = { id: "own_a", name: "字", assetId: "asset" };
    let reads = 0, ok = false, now = 0;
    const lib = load("lib/hand-fonts.ts", {
        "./kv-db": { registerKvMigration() { }, kvGet: () => JSON.stringify([font]) },
        "./theme-storage": { getThemeAssetDataUrl: async () => { reads++; return ok ? "data:font/woff;base64,AAAA" : null; } },
    }, { document: { fonts: { add() { } } }, FontFace: class { async load() { return this; } }, Date: { now: () => now } });
    for (let i = 0; i < 6; i++) await lib.ensureOwnHandFont(font);
    assert.equal(reads, 3);
    ok = true; now = 31_000;
    await lib.ensureOwnHandFont(font);
    await lib.ensureOwnHandFont(font);
    assert.equal(reads, 4);
    assert.ok(lib.isOwnHandFontReady(font.id));
});

test("匯入字型等待中改選別套就不切回去；沒改選照常選上匯入的", async () => {
    for (const repick of [true, false]) {
        const slots: any[] = [];
        let cursor = 0, finish!: (font: unknown) => void;
        const picked: unknown[] = [];
        const render = mount("components/character/handwriting-sheet.tsx", "HandwritingSheet", {
            react: {
                useState: (initial: any) => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], (next: any) => { slots[i] = next; }]; },
                useRef: (initial: any) => slots[cursor++] ??= { current: initial },
                useEffect: () => { }, useSyncExternalStore: () => [],
            },
            "@/lib/hand-fonts": { loadOwnHandFonts: () => [], importOwnHandFont: () => new Promise(resolve => { finish = resolve; }) },
            "@/lib/handwriting": { listHandwritings: () => [{ id: "b", name: "第二套" }] },
        });
        const find = (label: string) => { cursor = 0; return render({ name: "甲", value: "a", onChange: (id: unknown) => picked.push(id) }).find(node => node.props["aria-label"] === label)!.props; };
        find("字型檔").onChange({ target: { files: [{}] } });
        if (repick) find("第二套").onClick();
        finish({ id: "own_new" });
        await tick();
        assert.deepEqual(picked, repick ? ["b"] : ["own_new"]);
    }
});

test("匯出分得出完成、取消、失敗，分享沒結束前不算完成", async () => {
    let finish!: () => void, fail!: (error: unknown) => void;
    Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: { userAgent: "iPhone", canShare: () => true, share: () => new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; }) },
    });
    const file = () => downloadFile(new Blob(["x"]), "角色.json");
    let result: string | undefined;
    const done = exportCharacterAsJson(make()).then(value => { result = value; });
    for (let i = 0; i < 5 && !finish; i++) await tick();
    assert.equal(result, undefined);
    finish(); await done;
    assert.equal(result, "done");

    const cancelled = file(); fail(new DOMException("關掉", "AbortError"));
    assert.equal(await cancelled, "cancelled");
    const broken = file(); fail(new Error("壞了"));
    await assert.rejects(broken);
});
