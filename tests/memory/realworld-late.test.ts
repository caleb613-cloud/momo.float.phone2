// 定位權限被收回後，不再把先前的位置給角色；其他失敗照舊沿用十分鐘內的結果。座標都是假的
import "./helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as types from "../../lib/real-world/types";
import * as loc from "../../lib/real-world/location";
import { collectWeatherCities } from "../../lib/real-world/weather";
import { buildRelationshipLine } from "../../lib/real-world/relationship";
import { saveCharacters } from "../../lib/character-storage";
import * as profile from "../../lib/real-world/self-profile";
import { mountFile } from "./helpers/mount-file";
import "./helpers/fake-idb";

type Fail = (e: unknown) => void;
const pos = { coords: { latitude: 10, longitude: 20, accuracy: 10 } };
const gps = (state: string, code = 0) => Object.defineProperties(navigator, {
  permissions: { configurable: true, value: { query: async () => ({ state }) } },
  geolocation: { configurable: true, value: { getCurrentPosition: (ok: (p: unknown) => void, fail: Fail) => { if (code) fail({ code }); else ok(pos); } } },
});
const located = async () => {
  loc.resetLocationStateForTests(); gps("granted");
  types.saveRealWorldSettings(types.normalizeRealWorldSettings({ location: { enabled: true } }));
  globalThis.fetch = async () => Response.json({ city: "花蓮市", countryName: "台灣", locality: "" });
  assert.equal((await loc.locationForTurn("a"))?.kind, "place");
};

test("收回定位權限：聊天、天氣、設定頁都不再用先前的位置", async () => {
  for (const [state, code] of [["denied", 0], ["prompt", 1]] as const) {
    await located();
    gps(state, code);
    assert.equal(await loc.locationForTurn("a"), null, state);
    assert.equal(loc.getLocationResult()?.kind, "fail");
    assert.equal(loc.locatedWeatherCity(types.loadRealWorldSettings()), "");
    gps("granted");
    assert.equal((await loc.locationForTurn("a"))?.kind, "place", "重新允許就恢復");
  }
});

test("只是逾時或收不到訊號：照舊用十分鐘內的位置", async () => {
  for (const code of [2, 3]) {
    await located();
    gps("granted", code);
    assert.equal((await loc.locationForTurn("a"))?.kind, "place");
  }
});

test("刪掉的角色不再查他城市的天氣；設定留著，角色回來就照查；名單還沒讀進來時不當成刪了", () => {
  loc.resetLocationStateForTests();
  const people = [{ id: "a", name: "小禾" }, { id: "b", name: "阿澈" }] as never[];
  types.saveRealWorldSettings(types.normalizeRealWorldSettings({ characters: { a: { city: "花蓮市" }, b: { city: "基隆市" } } }));
  saveCharacters([]);
  assert.deepEqual(collectWeatherCities(), ["花蓮市", "基隆市"]);
  saveCharacters([people[0]]);
  assert.deepEqual(collectWeatherCities(), ["花蓮市"]);
  assert.equal(types.loadRealWorldSettings().characters.b?.city, "基隆市");
  saveCharacters(people);
  assert.deepEqual(collectWeatherCities(), ["花蓮市", "基隆市"]);
});

test("請他寫自我檔案：帶上你們的關係，沒填就不多帶；只打一次 API", async () => {
  const sent: string[] = [];
  const write = async (relations: string[]) => {
    types.saveRealWorldSettings(types.normalizeRealWorldSettings({ characters: { a: { worldView: "ai_self", relations } } }));
    const at = sent.length;
    const state: unknown[] = [];
    let slot = 0;
    const view = mountFile("components/real-world/self-profile-cards.tsx", "SelfProfileCard", {
      react: { useState: (v: unknown) => { const i = slot++; if (!(i in state)) state[i] = typeof v === "function" ? (v as () => unknown)() : v; return [state[i], (x: unknown) => { state[i] = x; }]; }, useRef: (v: unknown) => ({ current: v }) },
      "@/lib/api-helpers": { simpleLLMCall: async (_c: unknown, messages: Array<{ content: string }>) => { sent.push(messages.map(m => m.content).join("\n")); return { content: "備忘" }; } },
      "@/lib/tone-rule": { toneAfter: (text: string) => text },
      "@/lib/character-storage": { loadCharacters: () => [{ id: "a", name: "小禾" }] },
      "@/lib/settings-storage": { loadApiConfigs: () => [{ id: "api" }], loadBindingConfig: () => ({}), resolveBinding: () => ({ apiConfigId: "api" }) },
      "@/lib/real-world/self-profile": { getAiSelfProfile: () => undefined, saveAiSelfProfile: () => true, clipAiSelfProfile: (text: string) => text },
      "@/lib/real-world/prompt": { buildAiSelfIdentityLines: () => ["你是模型本身"], resolveAiSelfModelName: () => "" },
      "@/lib/real-world/relationship": { buildRelationshipLine },
    }, {});
    const find = (node: unknown): { onClick?: () => Promise<void> } | null => {
      if (Array.isArray(node)) { for (const item of node) { const hit = find(item); if (hit) return hit; } return null; }
      const props = (node as { props?: { onClick?: () => Promise<void>; children?: unknown; className?: string } } | null)?.props;
      if (!props) return null;
      return props.onClick && /寫/.test(JSON.stringify(props.children)) ? props : find(props.children);
    };
    await find((view.out as unknown as { SelfProfileCard: (p: object) => unknown }).SelfProfileCard({ characterId: "a" }))!.onClick!();
    assert.equal(sent.length, at + 1);
    return sent[at];
  };
  assert.match(await write(["朋友"]), /你和對方的關係：朋友/);
  assert.doesNotMatch(await write([]), /的關係：/);
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const words = (node: any): string => Array.isArray(node) ? node.map(words).join("") : typeof node === "string" || typeof node === "number" ? String(node) : node?.props ? words(node.props.children) : "";

/** 按「請他寫／更新」，他回 reply；during 是等的時候做的事 */
async function askHimToWrite(reply: string, during?: () => void) {
  profile.saveAiSelfProfile("p", "舊稿");
  let calls = 0, answer!: (v: unknown) => void;
  const view = mountFile("components/real-world/self-profile-cards.tsx", "SelfProfileCard", {
    "@/lib/real-world/self-profile": profile, "@/lib/character-storage": { loadCharacters: () => [] },
    "@/lib/real-world/prompt": { resolveAiSelfModelName: () => "", buildAiSelfIdentityLines: () => [] },
    "@/lib/settings-storage": { loadBindingConfig: () => ({}), resolveBinding: () => ({ apiConfigId: "c" }), loadApiConfigs: () => [{ id: "c" }] },
    "@/lib/api-helpers": { simpleLLMCall: () => { calls++; return new Promise(r => { answer = r; }); } },
  });
  const nodes = () => view.render({ characterId: "p" });
  nodes().find(n => n.type === "button")!.props.onClick();
  during?.();
  answer({ content: reply });
  await new Promise(r => setImmediate(r));
  return { nodes, calls: () => calls, hint: () => words(nodes().filter(n => n.type === "span" && n.props.className === "rw-hint")), saved: () => profile.getAiSelfProfile("p")?.text };
}
const CUT = "已更新，寫太長只留前 1200 字";

test("自我檔案寫超過 1200 字：存前面的，跟她說只留了多少；剛好 1200 字照舊只說已更新", async () => {
  const long = await askHimToWrite("字".repeat(1201));
  assert.equal(long.hint(), CUT);
  assert.equal(long.saved(), "字".repeat(1200));
  assert.equal(long.calls(), 1);
  const emoji = await askHimToWrite("字".repeat(1199) + "😃");
  assert.equal(emoji.hint(), CUT);
  assert.equal(emoji.saved(), "字".repeat(1199), "表情不切一半");
  const fits = await askHimToWrite("字".repeat(1200) + "\n");
  assert.equal(fits.hint(), "已更新");
});

test("等的時候她改過檔案：問過才換，換上去一樣說只留了多少", async () => {
  const late = await askHimToWrite("字".repeat(1201), () => profile.saveAiSelfProfile("p", "她剛改的"));
  assert.equal(late.saved(), "她剛改的");
  const dialog = late.nodes().find(n => n.props.onConfirm)!.props;
  assert.equal(dialog.message, "字".repeat(1200), "給她看的就是會存下的");
  dialog.onConfirm();
  assert.equal(late.hint(), CUT);
  assert.equal(late.saved(), "字".repeat(1200));
});
