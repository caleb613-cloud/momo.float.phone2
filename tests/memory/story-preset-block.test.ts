// 劇情「大預設的條目」拿掉：以前的勾選不生效，送出去的字跟沒勾過的一模一樣
import { newChar } from "./helpers/memory-kit";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { generateStoryCompletion } from "../../lib/story-engine";
import { loadBindingConfig, loadPresets, saveBindingConfig, savePresets } from "../../lib/settings-storage";

let body = "";
(globalThis as { fetch: unknown }).fetch = async (_: string, init: { body: string }) => { body = init.body; return new Response(JSON.stringify({ choices: [{ message: { content: "<content>他抬起頭。</content>" }, finish_reason: "stop" }] })); };
const line = (id: string) => [{ id: "m1", sessionId: "s1", characterId: id, role: "user", rawContent: "我推開門", createdAt: "2026-12-20T04:00:00.000Z" }] as never;
async function sent(id: string, enabledPresetPromptIds?: string[]) {
  body = ""; Math.random = () => 0.4;
  await generateStoryCompletion(id, line(id), { participantIds: [id], settings: enabledPresetPromptIds ? { enabledPresetPromptIds } as never : undefined });
  assert.ok(body); return body;
}

test("內建預設、有順序表、沒有順序表、順序表漏了一條的自訂預設：舊勾選都不影響送出的字", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-30T12:34:00+08:00") });
  const { id } = newChar();
  const plain = await sent(id); assert.equal(await sent(id, []), plain);
  const base = loadPresets()[0], prompts = [{ identifier: "x1", name: "自訂一", role: "system", content: "自訂條目甲", enabled: true }, { identifier: "x2", name: "自訂二", role: "system", content: "自訂條目乙", enabled: true }];
  for (const [presetId, order] of [["p_order", prompts.map(p => ({ identifier: p.identifier, enabled: true }))], ["p_none", []], ["p_miss", [{ identifier: "x2", enabled: true }]]] as const) {
    savePresets([...loadPresets().filter(p => p.id !== presetId), { ...base, id: presetId, name: presetId, builtIn: false, prompts, prompt_order: order } as never]);
    const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, presetId } } as never);
    const all = await sent(id); assert.ok(all.includes("自訂條目甲"), presetId);
    assert.equal(await sent(id, ["x2"]), all, presetId);
  }
});
