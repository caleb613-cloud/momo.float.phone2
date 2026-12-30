// 本地資料庫給角色看的內容：每個會存金鑰、權杖、密碼的地方都遮掉；一般內容照舊，存的資料和備份不動（全部是假金鑰）
import { newChar } from "./helpers/memory-kit";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { inspectLocalDataFields, listLocalDataDirectory, readLocalDataFile, readLocalDataRecord, searchLocalDataRecords } from "../../lib/local-data-fs";
import "./helpers/fake-idb";

const S = (name: string) => `FAKE${name}0secret`;
/** [放在哪, 存的內容]。S(...) 的每一個都是不能給角色看到的 */
const KV: Record<string, unknown> = {
  ai_phone_api_configs_v1: [{ id: "1", name: "主要", apiKey: S("api"), baseUrl: `https://a.test/v1?key=${S("url")}&mode=fast` }],
  ai_phone_voice_configs_v1: [{ id: "v", apiKey: S("voice"), defaultVoice: "溫柔" }],
  ai_phone_image_generation_settings_v1: { apiKey: S("img"), novelai: { apiKey: S("nai") }, openaiPresets: [{ apiKey: S("preset"), model: "圖" }], imageHosting: { imgbbApiKey: S("host") } },
  float_real_world_v1: { cwaAuthCode: S("cwa"), user: { city: "台中" } },
  ai_phone_rest_tools_v1: [{ id: "r", name: "查天氣", endpoint: `https://u:${S("pass")}@b.test/x?city={{city}}&token=${S("query")}`, headers: { Authorization: S("auth"), "X-Custom": S("custom"), Accept: "application/json" }, fixedParams: { appid_key: S("fixed"), units: "metric" }, bodyTemplate: `{"api_key":"${S("body")}","q":"{{query}}"}` }],
  ai_phone_composite_tools_v1: [{ id: "c", name: "流程", steps: [{ id: "s", argsTemplate: `{"password": "${S("args")}", "city": "台南"}`, script: `fetch(u, { headers: { "X-Api-Key": "${S("script")}" } })` }] }],
  ai_phone_mcp_servers_v1: [{ id: "m", name: "伺服器", url: `https://c.test/mcp?access_token=${S("mcpurl")}`, headers: { "X-Whatever": S("mcphead") }, accessToken: S("access"), refreshToken: S("refresh"), oauthClientSecret: S("client") }],
  weixin_bots_v1: [{ id: "w", botToken: S("weixin"), nickname: "周遠" }],
  line_bots_v1: [{ id: "l", channelAccessToken: S("line"), nickname: "林澄" }],
  ai_phone_agent_computer_cfg_v1: { endpoint: "https://d.test", token: S("computer") },
  ai_phone_qa_github_v1: { owner: "me", repo: "x", token: S("github") },
  ai_phone_package_keys_v1: { ship24: S("ship"), track17: S("track") },
  ai_phone_package_unreadable_v1: `{"ship24":"${S("broken")}", 壞掉`,
  ai_phone_netease_cookie_v1: `MUSIC_U=${S("cookie")}`,
  netease_cookie_v1: `MUSIC_U=${S("oldcookie")}`,
  ai_phone_resource_hub_identity_v1: S("identity"),
  ai_phone_resource_hub_my_uploads_v1: [{ path: "資源/a", name: "主題", ownerKey: S("owner") }],
  ai_phone_resource_hub_upload_cfg_v1: { githubToken: S("hub"), endpoint: "https://e.test" },
  "wb-tripo-api-key": S("tripo"),
  mixology_connectors_v1: [{ id: "x", name: "聯結", url: "https://f.test", headers: { "X-Thing": S("mix") }, body: `{\\"secret\\":\\"${S("mixbody")}\\"}` }],
  "ai_phone_custom_app_data_v1:app:settings": [{ id: "cfg", authCode: S("appauth"), pwd: S("apppwd"), accessKey: S("appaccess"), city: "高雄" }],
  "ai_phone_custom_app_data_v1:app:rows": [{ key: "apiKey", value: S("row") }, { key: "city", value: "花蓮" }],
  "ai_phone_custom_app_data_v1:app:group": { apiKeys: { openai: S("group") }, color: "藍" },
  "chat_plugin_data_v1:p": { credential: S("plugin"), mood: "開心" },
};
const LS: Record<string, string> = { float_brave_search_api_key: S("brave"), some_old_client_secret: S("lsold") };
/** 沒有欄位名稱提示的，認得出常見金鑰的長相 */
const SHAPED = { openai: `sk-${"a1B2".repeat(8)}`, github: `ghp_${"a1B2".repeat(9)}`, google: `AIza${"a1B2c".repeat(7)}`, jwt: `eyJ${"a1B2".repeat(6)}.${"a1B2".repeat(6)}.${"a1B2".repeat(6)}`, cwa: "CWA-12345678-ABCD-1234-ABCD-123456789ABC" };
const NOTES = Object.values(SHAPED).map(value => `我把 ${value} 貼在這`).join("\n");
const raw = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value);
const LEAK = /FAKE[a-z0-9]*?0secret/i;
const clean = (value: unknown, where: string) => { const text = JSON.stringify(value) ?? ""; assert.equal(LEAK.exec(text)?.[0], undefined, where); for (const [name, secret] of Object.entries(SHAPED)) assert.ok(!text.includes(secret), `${where} ${name}`); };

const moduleOf = (type: "kv" | "localStorage", key: string) => DATA_MODULES.find(module => module.sources.some(source => source.type === type && !source.includeAll && (source.keys?.includes(key) || source.prefixes?.some(prefix => key.startsWith(prefix)))))?.id ?? "cache";
const FILES = [...Object.keys(KV).map(key => [key, `/${moduleOf("kv", key)}/kv/${encodeURIComponent(key)}.json`]), ...Object.keys(LS).map(key => [key, `/${moduleOf("localStorage", key)}/localStorage/${key}.json`])];
const put = (db: string, store: string, keyPath: string, rows: object[]) => new Promise<void>(resolve => { const open = indexedDB.open(db, 1); open.onupgradeneeded = () => open.result.createObjectStore(store, { keyPath }); open.onsuccess = () => { const tx = open.result.transaction([store], "readwrite"); for (const row of rows) tx.objectStore(store).put(row); tx.oncomplete = () => resolve(); }; });
before(async () => {
  newChar();
  await put("AiPhoneKvDB", "entries", "key", Object.entries(KV).map(([key, value]) => ({ key, value: raw(value) })));
  await put("AiPhoneChatDB", "messages", "id", [{ id: "m1", sessionId: "s", role: "user", content: `${NOTES}\n今天的鑰匙忘在店裡，密碼是小貓的生日`, mediaData: { apiKey: S("inrow") } }]);
  const ls = (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage; for (const [key, value] of Object.entries(LS)) ls.setItem(key, value);
});

for (const [key, path] of FILES) test(`遮掉：${key}`, async () => {
  const all = await readLocalDataFile({ path }); clean(all, "讀整份");
  assert.match(JSON.stringify(all), /\*\*\*/, "看得出那裡有東西，只是遮掉");
  clean(await inspectLocalDataFields({ path }), "看欄位");
  clean(await searchLocalDataRecords({ path, query: "" }), "搜尋");
  assert.equal(((await searchLocalDataRecords({ path, query: "0secret" })) as { records?: unknown[]; results?: unknown[] }).results?.length ?? 0, 0, "拿金鑰去搜也搜不到");
  for (const fields of [["headers"], ["0.headers.X-Custom"], ["headers.X-Custom", "headers.X-Whatever", "headers.X-Thing"], ["fixedParams.appid_key"], ["novelai.apiKey", "openaiPresets.0.apiKey"], ["endpoint", "url", "baseUrl", "body", "bodyTemplate"], ["steps.0.argsTemplate", "steps.0.script"], ["value", "0.value", "apiKeys.openai", "cwaAuthCode", "ownerKey", "ship24", "authCode", "pwd", "accessKey", "credential"]]) clean(await readLocalDataFile({ path, fields }), `挑欄位 ${fields}`);
});

test("列目錄的預覽、整機搜尋、單筆紀錄也都遮；認得出貼在文字裡的金鑰", async () => {
  for (const module of DATA_MODULES) for (const type of ["kv", "localStorage"]) if (module.sources.some(source => source.type === type)) clean(await listLocalDataDirectory({ path: `/${module.id}/${type}` }), `${module.id} ${type}`);
  const chat = "/chat/indexeddb/AiPhoneChatDB/messages";
  for (const got of [await listLocalDataDirectory({ path: chat }), await readLocalDataFile({ path: chat }), await readLocalDataRecord({ path: chat, key: "m1" }), await inspectLocalDataFields({ path: chat }), await searchLocalDataRecords({ path: "/", query: "0secret" }), await searchLocalDataRecords({ path: "/", query: "店" })]) clean(got, "聊天");
});

test("一般內容照舊：不是金鑰的欄位、佔位符、說到鑰匙和密碼的話都看得到；存的資料沒動", async () => {
  const read = async (key: string) => JSON.stringify(await readLocalDataFile({ path: FILES.find(([name]) => name === key)![1] }));
  for (const [key, ...seen] of [["ai_phone_api_configs_v1", "主要", "https://a.test/v1?key=***&mode=fast"], ["ai_phone_voice_configs_v1", "溫柔"], ["float_real_world_v1", "台中"], ["ai_phone_rest_tools_v1", "查天氣", "city={{city}}", "application/json", "metric", "{{query}}", "b.test"], ["ai_phone_composite_tools_v1", "台南"], ["ai_phone_mcp_servers_v1", "伺服器", "c.test/mcp"], ["weixin_bots_v1", "周遠"], ["ai_phone_resource_hub_my_uploads_v1", "主題"], ["ai_phone_custom_app_data_v1:app:settings", "高雄"], ["ai_phone_custom_app_data_v1:app:rows", "花蓮"], ["ai_phone_custom_app_data_v1:app:group", "藍"], ["chat_plugin_data_v1:p", "開心"]]) { const text = await read(key); for (const word of seen) assert.ok(text.includes(word), `${key} ${word}`); }
  assert.match(JSON.stringify(await readLocalDataFile({ path: "/chat/indexeddb/AiPhoneChatDB/messages" })), /今天的鑰匙忘在店裡，密碼是小貓的生日/);
  const kept = await new Promise<{ key: string; value: string }[]>(resolve => { const open = indexedDB.open("AiPhoneKvDB"); open.onsuccess = () => { const all = open.result.transaction(["entries"], "readonly").objectStore("entries").getAll(); all.onsuccess = () => resolve(all.result); }; });
  for (const [key, value] of Object.entries(KV)) assert.equal(kept.find(row => row.key === key)!.value, raw(value), key);
});
