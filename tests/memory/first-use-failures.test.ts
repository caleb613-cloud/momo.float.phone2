// 失敗時說對原因：市場沒同步不寫成零個、生成失敗分清楚沒連上／讀不懂／沒有結果、工坊說明指得到助手。
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { explainGenerateError, nothingFoundText } from "../../lib/generate-error";
import { lastMarketSync, marketEmptyText, marketStatusText, rememberMarketSync } from "../../lib/market-sync";
import { MASCOT_SESSION_ID } from "../../lib/mascot-settings";
import { loadApiConfigs, saveApiConfigs } from "../../lib/settings-storage";
import { generateShoppingSearchResults } from "../../lib/shopping-engine";

test("應用市場：沒同步過就失敗給重試，不說零個；有上次的就標時間；確定同步成功才說沒有應用", () => {
  const never = { busy: false, error: "連不上伺服器，先看網路，再試一次", syncedAt: null, query: "" };
  assert.deepEqual(marketEmptyText(never), { text: "還沒拿到應用清單。連不上伺服器，先看網路，再試一次", retry: true });
  assert.equal(marketEmptyText({ ...never, query: "小遊戲" }).retry, true, "正在搜尋也不說查無結果");
  assert.equal(marketEmptyText({ ...never, error: "" }).text, "正在載入…");
  assert.match(marketEmptyText({ ...never, error: "", syncedAt: 1 }).text, /還沒有上架的應用/);
  assert.match(marketEmptyText({ ...never, error: "", syncedAt: 1, query: "小遊戲" }).text, /沒有找到/);
  const now = new Date(2026, 5, 2, 21, 5).getTime();
  const status = (patch: object) => marketStatusText({ refreshing: false, failed: false, syncedAt: null, count: "0 個應用", ...patch }, now);
  assert.equal(status({ failed: true }), "市場未同步");
  assert.equal(status({}), "同步中…");
  assert.equal(status({ failed: true, syncedAt: new Date(2026, 5, 2, 9, 3).getTime() }), "上次同步 09:03");
  assert.equal(status({ failed: true, syncedAt: new Date(2026, 5, 1, 9, 3).getTime() }), "上次同步 6/1 09:03");
  assert.equal(status({ syncedAt: now }), "0 個應用");
  assert.equal(lastMarketSync(), null);
  rememberMarketSync([], [], now);
  assert.equal(lastMarketSync()?.at, now);
});

test("生成失敗的視窗：連線、讀不懂、空白、沒有結果各說各的，也說能不能重試", () => {
  const off = explainGenerateError("Failed to fetch", "暫時無法解析微博內容。");
  assert.equal(off.kind, "connection"); assert.equal(off.title, "這次沒有連上"); assert.match(off.text, /連不上服務商/);
  assert.equal(explainGenerateError("API 錯誤 401: bad").kind, "connection");
  assert.match(explainGenerateError("未找到可用的 API 配置").text, /「API 設定」/);
  for (const raw of ["未找到有效的搜尋結果商品塊", "無法解析微博內容", "回應缺少備忘錄段落"]) {
    const bad = explainGenerateError(raw);
    assert.equal(bad.kind, "unreadable", raw); assert.match(bad.text, /直接再試一次/); assert.doesNotMatch(bad.title + bad.text, /同步|商品塊/);
  }
  assert.equal(explainGenerateError("無法解析微博內容", "暫時無法解析微博內容。").title, "暫時無法解析微博內容。");
  assert.equal(explainGenerateError("LLM 返回為空").kind, "blank");
  assert.match(explainGenerateError(nothingFoundText("耳機")).text, /「耳機」相關的商品。換個說法/);
  assert.equal(explainGenerateError("Failed to fetch", "暫時無法完成留言。").title, "暫時無法完成留言。");
});

test("購物搜尋：真的送出一次，讀不懂和沒有結果分得開，都不蓋掉上次的結果", async () => {
  newChar();
  if (!loadApiConfigs().length) saveApiConfigs([{ id: "a", name: "測試", provider: "openai", apiKey: "k", baseUrl: "https://example.com/v1", defaultModel: "m" } as never]);
  const real = globalThis.fetch;
  let sent = 0;
  const reply = async (text: string) => {
    globalThis.fetch = (async () => { sent += 1; return new Response(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: "stop" }] }), { headers: { "content-type": "application/json" } }); }) as typeof fetch;
    try { return await generateShoppingSearchResults("耳機", ""); } finally { globalThis.fetch = real; }
  };
  const none = await reply("沒有找到相關商品");
  assert.equal(none.result, null); assert.equal(explainGenerateError(none.error!).kind, "nothing");
  const bad = await reply("好的，以下是一些耳機推薦：A 牌、B 牌");
  assert.equal(explainGenerateError(bad.error!).kind, "unreadable");
  assert.equal(sent, 2);
});

test("工坊說明：不再叫人找桌面上的小卷，按鈕直接開助手", () => {
  const qa = readFileSync("components/phone-qa-app.tsx", "utf8");
  assert.doesNotMatch(qa, /桌面上的小卷/);
  assert.match(qa, /appId: "chat", sessionId: MASCOT_SESSION_ID[\s\S]{0,80}開啟 AI 助手/);
  assert.equal(MASCOT_SESSION_ID, "mascot");
});
