// API 設定分三區、向量先選一家、填錯說得清楚、新手清單的向量那一步
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import { realLibs, words } from "./helpers/real-libs";
import { tick } from "./helpers/mini-mount";
import { loadApiConfigs, loadBindingConfig, resolveAuxiliaryApiConfig, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import { explainApiFailure } from "../../lib/api-failure";
import { VECTOR_PROVIDERS, apiUrlProblem, checkMemoryApiForm, vectorProviderOf } from "../../lib/vector-providers";
import { isEmbeddingModelName } from "../../lib/memory-embedding";
import { chatApiConfigs } from "../../lib/chat-api-configs";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";
import type { ApiConfig, BindingConfig } from "../../lib/settings-types";

const PANEL = "components/memory/memory-api-panel.tsx";
const KEY = "fixture-value-123";
const api = (id: string, defaultModel: string, more: Partial<ApiConfig> = {}): ApiConfig => ({ id, name: id, provider: "Custom", apiKey: "k", baseUrl: "https://chat.example.com/v1", defaultModel, enableImageRecognition: false, enableImageGeneration: false, ...more });
const start = (configs: ApiConfig[], more: Partial<BindingConfig> = {}) => { saveApiConfigs(configs); saveBindingConfig({ globalDefaults: {}, characterBindings: [], ...more } as BindingConfig); };
const parts = { "@/components/ui/form": { Input: "Input", Toggle: "Toggle" }, "@/components/settings/aux-api-picker-dialog": { AuxApiPickerDialog: "Picker" }, "@/components/memory/vector-backfill": { VectorBackfill: "Backfill" } };

type Reply = { status: number; body: unknown };
async function form(slot: string, reply: () => Reply = () => ({ status: 200, body: { data: [{ embedding: [1, 2, 3] }], choices: [{ message: { content: "好" }, finish_reason: "stop" }] } })) {
    const calls: Array<{ url: string; body: any; auth: string }> = [];
    (globalThis as { fetch: unknown }).fetch = async (url: string, init: any) => {
        calls.push({ url: String(url), body: JSON.parse(init.body), auth: init.headers.Authorization });
        const { status, body } = reply();
        return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    };
    const page = mountFile(PANEL, "SlotForm", await realLibs(PANEL, parts)), panel = mountFile(PANEL, "SLOTS", await realLibs(PANEL, parts));
    const item = panel.out.SLOTS.find((entry: any) => entry.slot === slot);
    let saved = 0;
    const draw = () => {
        const data = { configs: loadApiConfigs(), binding: loadBindingConfig() };
        return page.render({ item, data, current: data.configs.find(config => config.id === (data.binding as any)[slot]) ?? null, onSaved: () => { saved++; } });
    };
    const button = (label: string) => draw().find(node => node.type === "button" && words(node) === label);
    const field = (value: string) => draw().find(node => node.type === "Input" && (node.props.placeholder === value || node.props.value === value))!;
    return {
        draw, button, calls, saved: () => saved, text: () => words(draw()[0]),
        type: (value: string, next: string) => field(value).props.onChange({ target: { value: next } }),
        async press(label: string) { button(label)!.props.onClick(); for (let i = 0; i < 20; i++) await tick(); },
    };
}

test("向量：先選好 Jina，只貼金鑰就能測試、存好並套用；前後空白會去掉", async () => {
    start([api("聊天", "chat-a")], { globalDefaults: { apiConfigId: "聊天" } });
    const page = await form("embeddingApiConfigId");
    assert.deepEqual(page.draw().filter(node => "aria-pressed" in node.props).map(node => [words(node), node.props["aria-pressed"]]), [["Jina", true], ["Google", false], ["OpenAI", false], ["SiliconFlow", false], ["其他", false]]);
    assert.match(page.text(), /已填好：api\.jina\.ai\/v1，jina-embeddings-v3/);
    assert.equal(page.draw().filter(node => node.type === "Input").length, 1, "只剩金鑰要填");
    assert.equal(page.draw().find(node => node.type === "a")!.props.href, "https://jina.ai/api-key");
    page.type("貼上金鑰", `  ${KEY}\n`);
    await page.press("測試並套用");
    assert.deepEqual(page.calls.map(call => [call.url, call.body.model, call.auth]), [["https://api.jina.ai/v1/embeddings", "jina-embeddings-v3", `Bearer ${KEY}`]]);
    const now = resolveAuxiliaryApiConfig("embeddingApiConfigId")!;
    assert.deepEqual([now.baseUrl, now.defaultModel, now.apiKey], ["https://api.jina.ai/v1", "jina-embeddings-v3", KEY]);
    assert.equal(page.saved(), 1);
    assert.deepEqual(chatApiConfigs(loadApiConfigs(), loadBindingConfig()).map(config => config.id), ["聊天"], "選聊天 API 的地方看不到它");
    assert.match(page.text(), /可以用，已存好並套用/);
});

test("向量：換一家會換網址、模型，也清掉剛貼的金鑰；選其他才要填三格；想改能點開", async () => {
    start([]);
    const page = await form("embeddingApiConfigId");
    page.type("貼上金鑰", KEY);
    await page.press("Google");
    assert.match(page.text(), /generativelanguage\.googleapis\.com\/v1beta\/openai，gemini-embedding-001/);
    assert.equal(page.draw().find(node => node.type === "Input")!.props.value, "");
    await page.press("修改");
    assert.equal(page.draw().filter(node => node.type === "Input").length, 3);
    await page.press("其他");
    assert.deepEqual(page.draw().filter(node => node.type === "Input").map(node => [node.props.value, node.props.placeholder]), [["", "例如 https://api.example.com/v1"], ["", "例如 text-embedding-3-small"], ["", "貼上金鑰"]]);
    assert.equal(page.draw().some(node => node.type === "a"), false);
});

test("向量：網址貼成網頁、模型沒填，不送出去；改成正確的一次填好", async () => {
    start([]);
    const page = await form("embeddingApiConfigId");
    await page.press("其他");
    page.type("例如 https://api.example.com/v1", "https://jina.ai/mcp/");
    page.type("貼上金鑰", KEY);
    await page.press("測試並套用");
    assert.match(page.text(), /這是 Jina 的網頁，不是 API 網址。要填 https:\/\/api\.jina\.ai\/v1/);
    await page.press("改成正確的");
    assert.match(page.text(), /已填好：api\.jina\.ai\/v1，jina-embeddings-v3/);
    assert.equal(page.calls.length, 0);
    await page.press("測試並套用");
    assert.equal(page.calls.length, 1);

    start([]);
    const blank = await form("embeddingApiConfigId");
    await blank.press("其他");
    blank.type("例如 https://api.example.com/v1", "https://vec.example.com/v1");
    blank.type("貼上金鑰", KEY);
    await blank.press("測試並套用");
    assert.match(blank.text(), /還沒填模型/);
    assert.equal(blank.calls.length, 0);
});

test("測試失敗：原始錯誤收在看詳細，金鑰哪裡都不出現；沒有存", async () => {
    start([]);
    const page = await form("embeddingApiConfigId", () => ({ status: 401, body: { error: { message: `Invalid API key: ${KEY}` } } }));
    page.type("貼上金鑰", KEY);
    await page.press("測試並套用");
    const box = page.draw().find(node => node.props.className === "mem-api-note")!;
    assert.match(words(box), /還沒套用：金鑰不對/);
    assert.match(words(page.draw().find(node => node.type === "details")!), /看詳細.*401/);
    assert.ok(!words(box).includes(KEY));
    assert.equal(loadApiConfigs().length, 0);
});

test("整理記憶：填新的就存進同一份清單，聊天那邊也選得到；誤填 Jina 會說不行；挑選時不列向量的", async () => {
    start([api("聊天", "chat-a"), api("向量組", "bge-m3")], { globalDefaults: { apiConfigId: "聊天" } });
    const page = await form("memorySummaryApiConfigId");
    page.type("例如 https://api.example.com/v1", "https://jina.ai/api-key");
    await page.press("測試並套用");
    assert.match(page.text(), /Jina 只做向量，不能整理記憶/);
    assert.equal(page.button("改成正確的"), undefined);
    page.type("https://jina.ai/api-key", "https://small.example.com/v1");
    page.type("例如 gpt-4o-mini", "small-chat");
    page.type("貼上金鑰", KEY);
    await page.press("測試並套用");
    const now = resolveAuxiliaryApiConfig("memorySummaryApiConfigId")!;
    assert.equal(now.defaultModel, "small-chat");
    assert.deepEqual(chatApiConfigs(loadApiConfigs(), loadBindingConfig()).map(config => config.id), ["聊天", now.id]);
    assert.equal(loadBindingConfig().globalDefaults.apiConfigId, "聊天");
    await page.press("從已存的選");
    assert.deepEqual(page.draw().find(node => node.type === "Picker")!.props.options.map((option: any) => option.id), ["聊天", now.id]);
});

test("重排序的表單照舊", async () => {
    start([]);
    const page = await form("rerankApiConfigId");
    assert.deepEqual(page.draw().filter(node => node.type === "Input").map(node => node.props.placeholder), ["https://api.example.com/v1", "貼上金鑰", "rerank-v3.5"]);
});

test("兩區寫現在用哪一組：沒選跟著全域預設；誤選到向量的照樣顯示並註明", async () => {
    const page = mountFile(PANEL, "MemoryApiZone", await realLibs(PANEL, parts));
    const show = (slot: string) => words(page.render({ slot, data: { configs: loadApiConfigs(), binding: loadBindingConfig() }, onSaved() {} })[0]);
    start([api("聊天", "chat-a"), api("向量組", "bge-m3")], { globalDefaults: { apiConfigId: "聊天" } });
    assert.match(show("memorySummaryApiConfigId"), /^整理記憶另外選一組幫他記下聊過的事，用便宜的模型就好跟著全域預設：聊天$/);
    assert.match(show("embeddingApiConfigId"), /^向量記憶設定向量幫他想起舊事，不能聊天還沒設定$/);
    start(loadApiConfigs(), { globalDefaults: { apiConfigId: "聊天" }, memorySummaryApiConfigId: "向量組", embeddingApiConfigId: "向量組" });
    assert.match(show("memorySummaryApiConfigId"), /使用中：向量組（這是向量模型，不能聊天）/);
    assert.match(show("embeddingApiConfigId"), /^向量記憶更改幫他想起舊事，不能聊天$/);
});

test("API 設定頁：聊天模型只列能聊天的，向量那幾組在向量記憶裡，一樣能編輯和刪除；別處改了選擇會跟著變", async () => {
    const file = "components/settings/api-settings.tsx";
    start([api("聊天", "chat-a"), api("向量組", "bge-m3")], { globalDefaults: { apiConfigId: "聊天" } });
    const page = mountFile(file, "ApiSettings", await realLibs(file, { "../phone-settings-app": { SettingsContext: { val: { setSubpageRightAction() {} } } }, "@/components/memory/memory-api-panel": { MemoryApiZone: "Zone" } }));
    page.render();
    const rowsIn = (nodes: any[]) => nodes.filter(node => node.props.role === "button").map(node => node.props["aria-label"]);
    const inZone = () => rowsIn([page.render().find(node => node.type === "Zone" && node.props.slot === "embeddingApiConfigId")!.props.children?.props.children].flat(9).filter(Boolean));
    const cards = () => { const all = rowsIn(page.render()); return all.slice(0, all.length - inZone().length); };
    const zone = (slot: string) => page.render().find(node => node.type === "Zone" && node.props.slot === slot)!;
    assert.deepEqual(cards(), ["編輯 聊天"]);
    assert.deepEqual(inZone(), ["編輯 向量組"]);
    assert.ok(page.render().some(node => node.props["aria-label"] === "刪除 向量組"));
    saveBindingConfig({ ...loadBindingConfig(), memorySummaryApiConfigId: "聊天" });
    assert.equal(zone("memorySummaryApiConfigId").props.data.binding.memorySummaryApiConfigId, "聊天");
    saveBindingConfig({ ...loadBindingConfig(), globalDefaults: { apiConfigId: "向量組" } });
    assert.deepEqual(cards(), ["編輯 聊天", "編輯 向量組"]);
    assert.match(words(page.render()[0]), /這是向量模型，不能聊天/);
    page.leave();
});

test("API 套用規則：選聊天 API 的小幫手不列向量的，向量和重排序照列", async () => {
    const { localFn } = await import("./helpers/local-fn");
    const { nonChatNote } = await import("../../lib/chat-api-configs");
    const apiConfigs = [api("聊天", "chat-a"), api("向量組", "bge-m3")];
    const config = { globalDefaults: {}, characterBindings: [], qaApiConfigId: "向量組" };
    const bindings = { apiConfigs, config, chatApiConfigs, nonChatNote, OPTIONAL_AUX_FIELDS: new Set(["rerankApiConfigId", "embeddingApiConfigId"]) };
    const aux = localFn("components/settings/binding-manager.tsx", "getAuxOptions", bindings);
    assert.deepEqual(aux("mascotApiConfigId").map((o: any) => o.id), ["聊天"]);
    assert.deepEqual(aux("qaApiConfigId").map((o: any) => [o.name, o.note]), [["聊天", undefined], ["向量組", "這是向量模型，不能聊天"]]);
    assert.equal(aux("embeddingApiConfigId").length, 2);
    const pick = localFn("components/settings/binding-manager.tsx", "getPickableOptions", { ...bindings, getBindingFieldOptions: () => apiConfigs });
    assert.deepEqual(pick("apiConfigId", undefined).map((o: any) => o.id), ["聊天"]);
    assert.deepEqual(pick("apiConfigId", "向量組").map((o: any) => o.id), ["聊天", "向量組"]);
    assert.equal(pick("presetId", undefined).length, 2, "別的欄位不受影響");
});

test("四家的模型都認得是向量模型；網址認得回是哪一家", () => {
    for (const item of VECTOR_PROVIDERS) {
        assert.ok(isEmbeddingModelName(item.model), item.id);
        assert.equal(vectorProviderOf(item.baseUrl)?.id, item.id);
        assert.equal(apiUrlProblem("embeddingApiConfigId", item), null, item.id);
    }
    assert.equal(vectorProviderOf("https://relay.example.com/v1"), null);
});

test("網址檢查：網頁擋下來，真的 API 網址不誤擋", () => {
    const fix = (baseUrl: string, slot = "embeddingApiConfigId" as never) => apiUrlProblem(slot, { baseUrl, model: "" })?.fix?.baseUrl;
    assert.equal(fix("https://jina.ai/embeddings/"), "https://api.jina.ai/v1");
    assert.equal(fix("jina.ai/mcp"), "https://api.jina.ai/v1");
    assert.equal(fix("https://api.jina.ai"), "https://api.jina.ai/v1");
    assert.equal(fix("https://platform.openai.com/api-keys"), "https://api.openai.com/v1");
    assert.equal(fix("https://generativelanguage.googleapis.com/v1beta"), "https://generativelanguage.googleapis.com/v1beta/openai");
    assert.match(apiUrlProblem("embeddingApiConfigId", { baseUrl: "https://vec.example.com/docs/start", model: "m" })!.text, /網頁/);
    for (const url of ["https://api.jina.ai/v1/embeddings", "https://relay.example.com/v1", "http://127.0.0.1:9000/v1", "https://openrouter.ai/api/v1", ""]) assert.equal(apiUrlProblem("embeddingApiConfigId", { baseUrl: url, model: "m" }), null, url);
    assert.equal(apiUrlProblem("memorySummaryApiConfigId", { baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini" }), null);
    assert.equal(checkMemoryApiForm("embeddingApiConfigId", { baseUrl: "", apiKey: "", model: "" }, null, "")!.text, "網址要以 https:// 開頭");
});

test("失敗分四種說；金鑰怎麼夾帶都拿掉", () => {
    const kind = (text: string) => explainApiFailure(new Error(text), KEY).kind;
    assert.equal(kind(`API 錯誤 401: {"detail":"Invalid API key."}`), "key");
    assert.equal(kind(`API 錯誤 400: {"error":{"message":"Please pass a valid API key"}}`), "key");
    assert.equal(kind(`API 錯誤 404: {"error":{"message":"The model x does not exist"}}`), "model");
    assert.equal(kind("該配置無可用向量模型"), "model");
    assert.equal(kind("API 錯誤 404: <html>Not Found</html>"), "url");
    assert.equal(kind("Failed to fetch"), "url");
    assert.equal(kind("Unexpected token '<', \"<!DOCTYPE\" is not valid JSON"), "url");
    assert.equal(kind(`API 錯誤 402: {"detail":"Insufficient account balance"}`), "quota");
    assert.equal(kind(`API 錯誤 429: {"error":{"message":"You exceeded your current quota"}}`), "quota");
    assert.equal(kind("API 錯誤 429: slow down"), "busy");
    assert.equal(kind("API 錯誤 502: bad gateway from load balancer"), "other");
    assert.equal(kind(`API 錯誤 400: {"error":{"message":"This model's maximum context length is 8192, not 9000"}}`), "other");
    const odd = "a/b+c=9";
    for (const key of [KEY, odd, "abc"]) for (const text of [`API 錯誤 400: key ${key} bad`, `https://x.example.com/v1?key=${encodeURIComponent(key)} failed`, `直接夾著${key}的`]) {
        const failure = explainApiFailure(new Error(text), key);
        assert.ok(!`${failure.text}${failure.detail}`.includes(key) && !failure.detail.includes(encodeURIComponent(key)), `${key} ${text}`);
    }
});

test("新手清單：API 後面多一步向量，可以跳過，不擋後面；走完或按過先不用的不會再出現", async () => {
    const file = "components/chat/onboarding-checklist.tsx";
    const progress = { characters: [] as unknown[], sessions: [] as unknown[] };
    const libs = await realLibs(file, {
        "@/lib/character-storage": { loadCharacters: () => progress.characters },
        "@/lib/chat-storage": { CHAT_MESSAGE_PUSHED_EVENT: "pushed", loadChatSessions: () => progress.sessions, loadChatMessages: () => [{ role: "assistant", content: "嗨" }], loadChatContacts: () => [], addChatContact() {}, createOrGetSession() {} },
        "@/lib/character-view": { orderCharacters: (list: unknown) => list },
    });
    const open = () => {
        const page = mountFile(file, "OnboardingChecklist", libs);
        page.render(); page.render();
        const buttons = () => page.render({ onOpenSession() {} }).filter(node => node.type === "button");
        return { page, labels: () => buttons().map(node => words(node)), find: (text: string) => buttons().find(node => words(node).includes(text) && !node.props["aria-label"])!, skip: () => buttons().find(node => node.props["aria-label"] === "跳過設定向量記憶") };
    };
    kvRemove("float_onboarding_dismissed_v1"); kvRemove("float_onboarding_vector_skipped_v1");
    start([api("聊天", "chat-a")], { globalDefaults: { apiConfigId: "聊天" } });
    const { takeVectorSetupRequest } = await import("../../lib/vector-setup-request");
    let went: unknown = null;
    window.addEventListener("mascot-navigate", event => { went = (event as CustomEvent).detail; });

    let list = open();
    assert.match(list.labels().join("|"), /設定 API.*\|2設定向量記憶.*\|跳過\|3建立第一個角色.*\|4開始聊天/);
    list.find("設定向量記憶").props.onClick();
    assert.deepEqual(went, { app: "settings", mode: "api" });
    assert.equal(takeVectorSetupRequest(), true);
    assert.equal(takeVectorSetupRequest(), false, "只算一次");
    assert.equal(list.find("建立第一個角色").props.disabled, false);

    // 測試成功存好之後就打勾
    saveApiConfigs([...loadApiConfigs(), api("向量組", "bge-m3")]);
    saveBindingConfig({ ...loadBindingConfig(), embeddingApiConfigId: "向量組" });
    assert.match(words(list.find("設定向量記憶")), /已完成/);
    assert.equal(list.skip(), undefined);
    saveBindingConfig({ ...loadBindingConfig(), embeddingApiConfigId: undefined });

    list.skip()!.props.onClick();
    assert.doesNotMatch(list.labels().join("|"), /向量/);
    assert.match(list.labels().join("|"), /2建立第一個角色/);
    list.page.leave();
    assert.doesNotMatch(open().labels().join("|"), /向量/, "跳過了，下次打開也不問");

    // 沒設向量也沒跳過：其他三步走完就整張收起
    kvRemove("float_onboarding_vector_skipped_v1");
    progress.characters = [{ id: "c1" }]; progress.sessions = [{ id: "s1", contactId: "c1" }];
    assert.deepEqual(open().labels(), []);
    // 按過先不用
    progress.characters = [];
    kvSet("float_onboarding_dismissed_v1", "1");
    assert.deepEqual(open().labels(), []);
    assert.equal(kvGet("float_onboarding_vector_skipped_v1"), null);
});

test("補上向量那一列：沒設向量不出現；缺幾條、補到哪、停止、補完各寫清楚", async () => {
    const file = "components/memory/vector-backfill.tsx";
    let count: unknown = null, state = { running: false, done: 0, total: 0, note: "" }, stopped = 0;
    const page = mountFile(file, "VectorBackfill", { "@/lib/memory-vector-backfill": { countMissingVectors: async () => count, vectorBackfillState: () => state, watchVectorBackfill: () => () => {}, runVectorBackfill() {}, stopVectorBackfill: () => { stopped++; } } }, { window: new EventTarget() });
    const show = async () => { page.render(); await tick(); return words(page.render()[0]); };
    assert.equal(await show(), "");
    page.leave();
    const again = async (next: unknown, run = state) => {
        count = next; state = { ...run, running: true }; page.render();
        state = run; return show();
    };
    assert.equal(await again({ missing: 7, total: 9 }), "還有 7 條舊記憶沒有向量補上向量");
    assert.equal(await again({ missing: 0, total: 9 }), "舊記憶都有向量了");
    assert.equal(await again({ missing: 4, total: 9 }, { running: false, done: 3, total: 7, note: "金鑰不對。補了 3 條" }), "金鑰不對。補了 3 條，還差 4 條。再按一次接著補補上向量");
    state = { running: true, done: 120, total: 340, note: "" };
    assert.equal(words(page.render()[0]), "已補 120／340 條停止");
    page.render().find(node => node.type === "button")!.props.onClick();
    assert.equal(stopped, 1);
});
