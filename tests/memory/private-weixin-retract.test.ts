// 微信雲端：沒讀到就收回的字不觸發世界書（假資料）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { buildWeixinCloudPromptMessages } from "../../lib/weixin-cloud-sync";
import { createWorldBook } from "../../lib/settings-storage";

const msg = (id: string, role: string, content: string, more = {}) => ({ id, sessionId: "s", role, content, status: "sent", createdAt: `2026-12-20T10:0${id}:00.000Z`, ...more });
const book = createWorldBook("設定");
book.entries = [{ uid: "e", key: "暗號", content: "世界書內容出現", use_regex: false, disable: false, constant: false, position: 0, depth: 4, probability: 100, useProbability: false, role: 0, insertion_order: 1 }] as never;
const sent = (history: object[]) => JSON.stringify(buildWeixinCloudPromptMessages({
  character: { id: "c", name: "角色", persona: "" }, preset: { prompts: [{ identifier: "worldInfoBefore", enabled: true, marker: true, role: "system", content: "" }, { identifier: "worldInfoAfter", enabled: true, marker: true, role: "system", content: "" }] }, worldBooks: [book], regexes: [], userIdentity: null,
  promptContext: { appId: "chat", promptHistory: [], worldBookActivationContext: "", recentBlocks: {}, coreMemories: [], longTermMemories: [] },
} as never, { history: history as never, skipEmptyGenerateGuard: true }));

test("沒讀到就收回的不觸發；沒收回、讀過才收回的照舊", () => {
  const hit = (history: object[]) => sent(history).includes("世界書內容出現");
  assert.ok(hit([msg("1", "user", "暗號")]));
  assert.ok(!hit([msg("1", "user", "暗號", { isRetracted: true }), msg("2", "user", "早安")]));
  assert.ok(hit([msg("1", "user", "暗號", { isRetracted: true }), msg("2", "assistant", "嗯"), msg("3", "user", "早安")]));
});
