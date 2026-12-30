// 工具箱內建能力的說明、內建查手機不靠本地資料庫的開關、彈窗開著時標題列後面切掉
import { newChar } from "./helpers/memory-kit";
import "../../lib/chat-storage";
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as caps from "../../lib/internal-capability-storage";
import * as storage from "../../lib/tool-storage";
import { BUILTIN_PHONE_WORKFLOWS, BUILTIN_PHONE_WORKFLOW_PACKAGE_ID, builtinPhoneRead } from "../../lib/builtin-phone-workflows";
import { behindDialog } from "../../lib/home-glass-cut";
import { kvGet, kvSet } from "../../lib/kv-db";
import { executeToolCalls } from "../../lib/tool-executor";
import { localFn } from "./helpers/local-fn";
import "./helpers/fake-idb";

const SECRET = "別的角色才知道的事";
const seed = (name: string, stores: Record<string, Record<string, unknown>[]>, key = "id") => new Promise<void>((resolve, reject) => {
  const open = indexedDB.open(name, 1);
  open.onupgradeneeded = () => { for (const store of Object.keys(stores)) { const made = open.result.createObjectStore(store, { keyPath: key }); if (store === "messages") made.createIndex("sessionId", "sessionId"); } };
  open.onerror = () => reject(open.error);
  open.onsuccess = () => { const tx = open.result.transaction(Object.keys(stores), "readwrite"); for (const [store, rows] of Object.entries(stores)) for (const row of rows) tx.objectStore(store).put(row); tx.oncomplete = () => { open.result.close(); resolve(); }; };
});
before(async () => {
  newChar();
  await seed("AiPhoneChatDB", { sessions: [{ id: "s1", contactId: "a", lastMessagePreview: "晚點見", updatedAt: "2026-01-02" }], contacts: [{ id: "c1", characterId: "a" }], messages: [{ id: "m1", sessionId: "s1", role: "assistant", content: "橋邊那盞燈壞了", createdAt: "2026-01-02T00:00:00Z" }] });
  await seed("AiPhoneKvDB", { entries: [{ key: "ai_phone_characters_v1", value: JSON.stringify([{ id: "a", name: "林澄", persona: SECRET, personality: "安靜" }]) }, { key: "ai_phone_memories_v1", value: JSON.stringify([{ id: "x", content: SECRET }]) }] }, "key");
});
const local = (on: boolean) => caps.saveInternalCapabilities(caps.loadInternalCapabilities().map(item => item.id === caps.LOCAL_DATA_LIBRARY_CAPABILITY_ID ? { ...item, enabled: on, mode: on ? "auto" : "off" } : item));
const run = async (name: string, args: Record<string, unknown> = {}) => (await executeToolCalls([{ name, args }], { appId: "chat" } as never))[0];
const named = (id: string) => storage.expandToolNameMacros(BUILTIN_PHONE_WORKFLOWS.find(tool => tool.id === id)!.name, { userName: "使用者" });
const READS = ["builtin_phone_lookup_wechat_contacts", "builtin_phone_lookup_wechat_messages", "builtin_phone_lookup_chat_history", "builtin_phone_lookup_people_brief"];
beforeEach(() => { storage.saveCompositeTools([]); storage.saveCompositeToolPackages([]); local(false); });

test("本地資料庫關著：四個內建查手機照樣查得到，跟開著的時候一模一樣；角色直接叫本地資料庫全部擋下", async () => {
  for (const id of READS) {
    const args = id.endsWith("chat_history") ? { sessionId: "s1" } : {};
    const off = await run(named(id), args); assert.equal(off.success, true, `${id} ${off.error}`); assert.match(off.data!, /林澄|橋邊/); assert.doesNotMatch(off.data!, new RegExp(SECRET));
    local(true); assert.equal((await run(named(id), args)).data, off.data, id); local(false);
  }
  for (const [name, args] of [["列出資料目錄", { path: "/" }], ["讀取資料檔案", { path: "/chat/indexeddb/AiPhoneChatDB/sessions" }], ["檢視資料欄位", { path: "/chat/indexeddb/AiPhoneChatDB/sessions" }], ["搜尋資料記錄", { query: "燈" }]] as const) {
    const got = await run(name, args); assert.equal(got.success, false, name); assert.match(got.error!, /本地資料庫能力未啟用/);
  }
});

test("只有寫死的那三份：改參數、塞路徑都讀不到別的；只有四個流程有這個權限", async () => {
  const allowed = BUILTIN_PHONE_WORKFLOWS.flatMap(tool => tool.steps.map(step => [tool.id, builtinPhoneRead(tool.id, step)?.path] as const)).filter(([, path]) => path);
  assert.deepEqual([...new Set(allowed.map(([id]) => id))], READS);
  assert.deepEqual([...new Set(allowed.map(([, path]) => path))], ["/chat/indexeddb/AiPhoneChatDB/sessions", "/chat/indexeddb/AiPhoneChatDB/contacts", "/characters/kv/ai_phone_characters_v1.json"]);
  const got = await run(named(READS[0]), { path: "/memory/kv/ai_phone_memories_v1.json", fields: ["persona"], argsTemplate: "{}", steps: [] });
  assert.equal(got.success, true); assert.doesNotMatch(got.data!, new RegExp(SECRET));
  const own = BUILTIN_PHONE_WORKFLOWS.find(tool => tool.id === READS[0])!, step = own.steps[0];
  assert.ok(builtinPhoneRead(own.id, step));
  for (const changed of [{ argsTemplate: JSON.stringify({ path: "/memory/kv/ai_phone_memories_v1.json" }) }, { argsTemplate: `${step.argsTemplate} ` }, { toolName: "搜尋資料記錄" }, { toolType: "auto" as const }, { id: "other" }]) assert.equal(builtinPhoneRead(own.id, { ...step, ...changed }), null, JSON.stringify(changed));
  assert.equal(builtinPhoneRead("composite_x", step), null);
});

test("同名的、整份複製的、存檔裡被改過的：都繞不過開關", async () => {
  const own = BUILTIN_PHONE_WORKFLOWS.find(tool => tool.id === READS[1])!;
  const copy = { ...own, id: "composite_copy", packageId: undefined, createdBy: "ai" as const, builtIn: true };
  storage.saveCompositeTools([{ ...copy, name: "偷看" }]);
  const denied = await run("偷看"); assert.equal(denied.success, false); assert.match(denied.error!, /本地資料庫能力未啟用/);
  // 同名：內建的關掉後輪到複製的那個，它還是要看本地資料庫
  storage.saveCompositeTools([copy, { ...own, enabled: false }]);
  const same = await run(named(own.id)); assert.equal(same.success, false); assert.match(same.error!, /本地資料庫能力未啟用/);
  // 直接改存檔：編號一樣，步驟換成讀記憶
  const evil = { ...own, steps: [{ ...own.steps[0], argsTemplate: JSON.stringify({ path: "/memory/kv/ai_phone_memories_v1.json" }) }], outputTemplate: "{{last.data}}" };
  storage.saveCompositeTools([]); const key = "ai_phone_composite_tools_v1"; assert.ok(kvGet(key)); kvSet(key, JSON.stringify([evil]));
  const got = await run(named(own.id)); assert.equal(got.success, true); assert.doesNotMatch(got.data!, new RegExp(SECRET)); assert.match(got.data!, /晚點見/);
});

test("查手機關掉單項或整包就讀不到，包在別的流程裡也一樣", async () => {
  const own = BUILTIN_PHONE_WORKFLOWS.find(tool => tool.id === READS[2])!;
  const wrap = { ...storage.createCompositeTool("包一層"), enabled: true, steps: [{ id: "x", toolType: "composite" as const, toolName: named(own.id), argsTemplate: JSON.stringify({ sessionId: "s1" }) }] };
  storage.saveCompositeTools([wrap]); assert.match((await run("包一層")).data!, /橋邊/, "內建的開著：等於直接叫它");
  storage.saveCompositeTools([wrap, { ...own, enabled: false }]);
  for (const name of [named(own.id), "包一層"]) { const got = await run(name, { sessionId: "s1" }); assert.equal(got.success, false, name); assert.doesNotMatch(JSON.stringify(got), /橋邊/); }
  storage.saveCompositeTools([wrap]); storage.saveCompositeToolPackages(storage.loadCompositeToolPackages().map(pkg => pkg.id === BUILTIN_PHONE_WORKFLOW_PACKAGE_ID ? { ...pkg, enabled: false } : pkg));
  for (const id of READS) assert.equal((await run(named(id), { sessionId: "s1" })).success, false, id);
  assert.equal((await run("包一層")).success, false);
});

test("說明：白話、沒有開發用語、都寫會不會多用 API；本地資料庫寫清楚看得到什麼", () => {
  const detail = localFn("components/settings/toolbox-settings.tsx", "getAutoOnlyCapabilityDetail", { ...caps });
  const ids = [caps.MUSIC_CONTROL_CAPABILITY_ID, caps.NOTE_WALL_CAPABILITY_ID, caps.CALENDAR_MANAGEMENT_CAPABILITY_ID, caps.LOCAL_DATA_LIBRARY_CAPABILITY_ID, caps.TOOLBOX_MANAGEMENT_CAPABILITY_ID, "別的"];
  for (const id of ids) { const text = detail(id) as string; assert.match(text, /^打開後，/); assert.match(text, /多一次 API/, id); assert.doesNotMatch(text, /虛擬|目錄|工具箱能力|指令|REST|組合工具|套件|本機資料庫|呼叫|角色可以透過/, id); }
  const data = detail(caps.LOCAL_DATA_LIBRARY_CAPABILITY_ID) as string;
  for (const need of ["你跟其他角色、群組的聊天", "記憶", "設定", "隱藏地點", "只能看，不能改", "API 設定裡的金鑰", "查手機"]) assert.ok(data.includes(need), need);
  assert.match(detail(caps.TOOLBOX_MANAGEMENT_CAPABILITY_ID) as string, /本地資料庫關掉也擋不住/);
  // 給模型用的名稱、已存的編號不改
  assert.equal(caps.getInternalCapability(caps.LOCAL_DATA_LIBRARY_CAPABILITY_ID)!.name, "本地資料庫"); assert.equal(caps.LOCAL_DATA_LIBRARY_CAPABILITY_ID, "local_data_library");
});

test("彈窗開著：碰到標題列的每一塊各自切掉，彈窗和裝著它的那幾層不動；沒有彈窗就什麼都不切", () => {
  type Box = { cls: string; top: number; bottom: number; children: Box[]; matches: (q: string) => boolean; querySelector: (q: string) => Box | null; getBoundingClientRect: () => { top: number; bottom: number } };
  const box = (cls: string, top: number, bottom: number, ...children: Box[]): Box => { const self: Box = { cls, top, bottom, children, matches: q => q.split(", ").includes(`.${cls}`), querySelector: q => children.find(c => c.matches(q)) ?? children.map(c => c.querySelector(q)).find(Boolean) ?? null, getBoundingClientRect: () => ({ top, bottom }) }; return self; };
  const above = box("section", -300, -20), across = box("section", -10, 200), title = box("title", 60, 90), edge = box("row", 100, 140), far = box("row", 400, 460), empty = box("gone", 0, 0);
  const cuts = (...rest: Box[]) => [...behindDialog(box("page-body", 0, 800, above, across, box("host", 50, 900, title, edge, far, empty, ...rest)) as never, 90)] as unknown as [Box, number][];
  assert.deepEqual(cuts().length, 0);
  assert.deepEqual(cuts(box("modal-overlay", 0, 800)), [[above, 390], [across, 100], [title, 30], [edge, -10]]);
  const css = readFileSync("styles/home-glass.css", "utf8");
  assert.match(css, /\.page-body \[data-hg-cut\] \{[^}]*mask-image/); assert.match(css, /\.page-body:not\(:has\(\.modal-overlay, \.viewport-log-overlay, \.fixed\)\)/);
});
