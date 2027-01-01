// 補上向量：只寫 embedding 一欄，等的時候被改過、刪掉的不碰，失敗停下來再按能接著補
import { newChar, put } from "./helpers/memory-kit";
import "./helpers/fake-idb";
import test from "node:test";
import assert from "node:assert/strict";
import { deleteMemoryEntry, loadMemoryEntries, patchMemoryEntry } from "../../lib/memory-storage";
import { countMissingVectors, runVectorBackfill, stopVectorBackfill, vectorBackfillState } from "../../lib/memory-vector-backfill";
import { EMBEDDING_DIMENSION_KV_KEY } from "../../lib/embedding-dimension";
import { EMBEDDING_COOLDOWN_KV_KEY } from "../../lib/embedding-cooldown";
import { resetEmbeddingArraySupport } from "../../lib/memory-embedding";
import { kvRemove } from "../../lib/kv-db";
import { loadApiConfigs, loadBindingConfig, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";

type Hook = (texts: string[], call: number) => Response | void | Promise<Response | void>;
let size = 4, hook: Hook = () => {};
const urls: string[] = [], sent: string[][] = [];
(globalThis as { fetch: unknown }).fetch = async (url: string, init: { body: string }) => {
    urls.push(String(url));
    const { input } = JSON.parse(init.body), texts: string[] = Array.isArray(input) ? input : [input];
    sent.push(texts);
    const special = await hook(texts, sent.length);
    if (special) return special;
    return new Response(JSON.stringify({ data: texts.map((_, index) => ({ index, embedding: Array(size).fill(0.5) })) }), { status: 200 });
};

let round = 0;
/** 新角色、新的向量模型名（快取才不會跨測試命中） */
function setup(vector = true) {
    const { id } = newChar();
    round++; size = 4; hook = () => {}; urls.length = 0; sent.length = 0;
    kvRemove(EMBEDDING_DIMENSION_KV_KEY); kvRemove(EMBEDDING_COOLDOWN_KV_KEY); resetEmbeddingArraySupport();
    if (vector) saveApiConfigs([...loadApiConfigs(), { id: "vec", name: "向量", provider: "Custom", baseUrl: "http://vec.test/v1", apiKey: "fixture-value", defaultModel: `embed-${round}`, enableImageRecognition: false, enableImageGeneration: false }]);
    saveBindingConfig({ ...loadBindingConfig(), embeddingApiConfigId: vector ? "vec" : undefined });
    return id;
}
const byId = async (character: string) => new Map((await loadMemoryEntries(character)).map(entry => [entry.id, entry]));
const many = async (character: string, count: number) => { for (let i = 0; i < count; i++) await put(character, `${character}-${String(i).padStart(2, "0")}`, `跟林澄走了第 ${i} 條路`); };

test("只多了 embedding，其他一個字都沒動；核心記憶和空的不送；只打向量", async () => {
    const id = setup();
    await put(id, `${id}-a`, "周遠帶了熱可可", { importance: 0.7, tags: ["熱可可"], metadata: { origin: "user_manual", recallCount: 3 } });
    await put(id, `${id}-box`, "那個週末去看海的經過", { metadata: { box: true, memberIds: [`${id}-a`] } });
    await put(id, `${id}-empty`, "  ");
    await put(id, `${id}-core`, "林澄怕冷", { type: "core" });
    const before = await byId(id);
    assert.deepEqual(await countMissingVectors(), { missing: 2, total: 2 });
    await runVectorBackfill();
    for (const [key, entry] of await byId(id)) {
        const { embedding, ...rest } = entry;
        assert.deepEqual(rest, before.get(key), key);
        assert.equal(embedding?.length, key.endsWith("-a") || key.endsWith("-box") ? 4 : undefined, key);
    }
    assert.ok(urls.every(url => url === "http://vec.test/v1/embeddings"));
    assert.deepEqual(vectorBackfillState(), { running: false, done: 2, total: 2, note: "" });
    assert.deepEqual(await countMissingVectors(), { missing: 0, total: 2 });
});

test("沒設向量 API：不算、不送", async () => {
    const id = setup(false);
    await put(id, `${id}-a`, "一起看星星");
    assert.equal(await countMissingVectors(), null);
    await runVectorBackfill();
    assert.equal(sent.length, 0);
});

test("長度跟現在的模型不同要重算；第一批算出來才知道，不為了問長度多打；一樣長的不重算", async () => {
    const id = setup();
    await put(id, `${id}-none`, "阿澈說了晚安");
    await put(id, `${id}-old`, "小晴借走了傘", { embedding: [1, 2] });
    await put(id, `${id}-same`, "許和修好了燈", { embedding: [1, 1, 1, 1] });
    assert.equal((await countMissingVectors())!.missing, 1, "還不知道長度，只算沒有的");
    await runVectorBackfill();
    const after = await byId(id);
    assert.deepEqual([`${id}-none`, `${id}-old`].map(key => after.get(key)!.embedding!.length), [4, 4]);
    assert.deepEqual(after.get(`${id}-same`)!.embedding, [1, 1, 1, 1]);
    assert.deepEqual(sent.flat().sort(), ["小晴借走了傘", "阿澈說了晚安"].sort());
});

test("限流：馬上停，寫清楚補了幾條；再按從缺的接著補，補過的不重送", async () => {
    const id = setup();
    await many(id, 25);
    hook = (_, call) => call > 1 ? new Response("too many requests", { status: 429 }) : undefined;
    await runVectorBackfill();
    assert.equal(vectorBackfillState().note, "請求太密或額度用完了，等一分鐘再試。補了 10 條");
    assert.equal(sent.length, 3, "第二批失敗後只多試一條");
    assert.equal((await countMissingVectors())!.missing, 15);
    const first = new Set(sent[0]);
    sent.length = 0; hook = () => {};
    await runVectorBackfill();
    assert.equal(sent.flat().length, 15);
    assert.ok(sent.flat().every(text => !first.has(text)));
    assert.equal((await countMissingVectors())!.missing, 0);
});

test("只有一條算不出來：其他照補；連續三條都不行就停", async () => {
    const id = setup();
    await many(id, 5);
    hook = texts => texts.some(text => text.includes("第 2 條")) ? new Response("bad input", { status: 400 }) : undefined;
    await runVectorBackfill();
    assert.equal(vectorBackfillState().note, "有 1 條算不出來。補了 4 條");
    assert.equal((await countMissingVectors())!.missing, 1);

    const next = setup();
    await many(next, 12);
    hook = () => new Response("oops", { status: 500 });
    await runVectorBackfill();
    assert.equal(sent.length, 4, "一批加三條");
    assert.match(vectorBackfillState().note, /補了 0 條$/);
});

test("等的時候改過內容、刪掉的，不會被舊的蓋掉", async () => {
    const id = setup();
    for (const key of ["改", "刪", "留"]) await put(id, `${id}-${key}`, `舊的${key}`);
    hook = async () => {
        await patchMemoryEntry(`${id}-改`, current => ({ ...current, content: "剛剛改好的" }));
        await deleteMemoryEntry(`${id}-刪`);
    };
    await runVectorBackfill();
    const after = await byId(id);
    assert.equal(after.get(`${id}-改`)!.content, "剛剛改好的");
    assert.equal(after.get(`${id}-改`)!.embedding, undefined);
    assert.equal(after.has(`${id}-刪`), false);
    assert.equal(after.get(`${id}-留`)!.embedding!.length, 4);
});

test("按停止：手上這批存好就停；同時只跑一份；中途換了向量 API 就不再送", async () => {
    const id = setup();
    await many(id, 30);
    hook = () => { assert.equal(vectorBackfillState().running, true); stopVectorBackfill(); };
    await Promise.all([runVectorBackfill(), runVectorBackfill()]);
    assert.equal(sent.length, 1);
    assert.equal((await countMissingVectors())!.missing, 20);
    assert.equal(vectorBackfillState().note, "補了 10 條");

    hook = () => { saveBindingConfig({ ...loadBindingConfig(), embeddingApiConfigId: undefined }); };
    await runVectorBackfill();
    assert.equal(sent.length, 2);
    assert.match(vectorBackfillState().note, /^向量 API 換了/);
});
