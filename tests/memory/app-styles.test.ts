// 各 App 的寫法選項：沒選過用第一個、每位角色各記各的、只送選到的那段、不多一次呼叫（假 API）
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { kvSet } from "../../lib/kv-db";
import { APP_STYLES, appStyle, appStyleRule, saveAppStyle, savedAppStyle, type StyleApp } from "../../lib/app-styles";

/** 真正送出去的整份（所有訊息接起來）和次數 */
async function sent(run: () => Promise<unknown>): Promise<string[]> {
  const out: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    out.push(JSON.parse(init.body).messages.map((m: { content: string }) => m.content).join("\n"));
    return (real as never as (u: string, i: unknown) => Promise<Response>)(url, init);
  }) as never;
  try { await run(); } catch { /* 假回覆不一定合格式，只看送了什麼 */ } finally { globalThis.fetch = real; }
  return out;
}
const only = (app: StyleApp, text: string, id: string) => {
  for (const style of APP_STYLES[app].styles) assert.equal(text.split(`【寫法：${style.name}】`).length - 1, style.id === id ? 1 : 0, `${app} ${style.name}`);
};
const idOf = (made: unknown) => (typeof made === "string" ? made : (made as { id: string }).id);

test("沒選過用第一個；每位角色、每個 App 各記各的；代號認不得就回預設；壞掉的存檔不擋", () => {
  for (const app of Object.keys(APP_STYLES) as StyleApp[]) assert.equal(savedAppStyle(app, "a").id, APP_STYLES[app].styles[0].id);
  saveAppStyle("strategy", "a", "ache");
  saveAppStyle("diary", ["a", "b"], "earnest");
  assert.deepEqual([savedAppStyle("strategy", "a").id, savedAppStyle("strategy", "b").id, savedAppStyle("diary", "b").id, savedAppStyle("vn", "a").id], ["ache", "tension", "earnest", "talk"]);
  assert.equal(appStyle("vn", "gone").id, "talk");
  kvSet("float_app_styles_v1", "[壞掉");
  assert.equal(savedAppStyle("strategy", "a").id, "tension");
  kvSet("float_app_styles_v1", "{}");
});

test("每一段都說明不能動的規則，也沒有放例句", () => {
  for (const app of Object.keys(APP_STYLES) as StyleApp[]) for (const style of APP_STYLES[app].styles) {
    const rule = appStyleRule(app, style);
    assert.match(rule, /照規定|一問一答/);
    assert.doesNotMatch(rule, /例如|「/);
  }
  assert.match(APP_STYLES.strategy.keep, /心動值、關係階段的規則和三個選項/);
  assert.match(APP_STYLES.strategy.keep, /照世界觀/);
});

test("攻略本：這一局選的寫法跟著同一次請求送，之後改別局不影響；舊局用預設；出題不帶", async () => {
  const id = idOf(newChar());
  const { startStrategyGame, answerStrategyScene, loadStrategyGames } = await import("../../lib/strategy-book");
  setModel(() => "【劇情】\n他把傘往她那邊挪了一點。\n【選項】\nA. 靠近一點\nB. 說謝謝\nC. 先走一步");
  const first = await sent(() => startStrategyGame({ characterId: id, mode: "novel", totalRounds: 5, style: "ache" }));
  assert.equal(first.length, 1); only("strategy", first[0], "ache");
  const game = loadStrategyGames().find(g => g.characterId === id)!;
  assert.equal(game.style, "ache");
  saveAppStyle("strategy", id, "sweet");
  const next = await sent(() => answerStrategyScene(game, "說謝謝"));
  assert.equal(next.length, 1); only("strategy", next[0], "ache");
  const { style: _style, ...old } = game;
  only("strategy", (await sent(() => answerStrategyScene(old as never, "說謝謝")))[0], "tension");
  const quiz = await startStrategyGame({ characterId: id, mode: "quiz", totalRounds: 5, style: "ache" });
  assert.equal(quiz.style, undefined);
});

test("漫卷、日記：照這位角色選的送一段，次數一樣", async () => {
  const id = idOf(newChar());
  const { generateVnCompletion } = await import("../../lib/vn-engine");
  const { generateDiaryEntryForCharacter } = await import("../../lib/diary-entry-engine");
  setModel(() => "好");
  const before = [await sent(() => generateVnCompletion(id, [])), await sent(() => generateDiaryEntryForCharacter(id, []))];
  only("vn", before[0][0], "talk"); only("diary", before[1][0], "jot");
  saveAppStyle("vn", id, "inner"); saveAppStyle("diary", id, "earnest");
  const after = [await sent(() => generateVnCompletion(id, [])), await sent(() => generateDiaryEntryForCharacter(id, []))];
  only("vn", after[0][0], "inner"); only("diary", after[1][0], "earnest");
  assert.deepEqual(after.map(c => c.length), before.map(c => c.length));
});

test("在場：主持人開場、追問和嘉賓回答都帶同一種聊法，成稿不帶", async () => {
  const id = idOf(newChar());
  const { previewInterviewMagazinePromptPayload, generateHostOpening } = await import("../../lib/interview-magazine-engine");
  saveAppStyle("interview", id, "deep");
  setModel(() => "{}");
  const real = await sent(() => generateHostOpening("雨天", [id]));
  only("interview", real[0], "deep");
  for (const mode of ["opening", "host", "answer"] as const) {
    const { messages } = await previewInterviewMagazinePromptPayload({ theme: "雨天", characterIds: [id], mode, transcript: [], question: "最近好嗎" });
    only("interview", messages.map(m => m.content).join("\n"), "deep");
  }
  const { messages } = await previewInterviewMagazinePromptPayload({ theme: "雨天", characterIds: [id], mode: "article", transcript: [] });
  only("interview", messages.map(m => m.content).join("\n"), "");
});

test("劇情：選著「自然文風」的角色，倉庫沒存過也照用；沒選過的用新預設；細膩慢熱舊字換新字", async () => {
  const st = await import("../../lib/story-storage");
  kvSet("ai_phone_story_scheme_repo_v1", "");
  const natural = st.effectiveStorySettings({ activeProseStyleSchemeId: "style-natural" });
  assert.equal(natural.activeProseStyleSchemeId, "style-natural");
  assert.equal(st.resolveActiveStorySchemes(natural).proseStyle?.name, "自然文風");
  assert.equal(st.resolveActiveStorySchemes(st.effectiveStorySettings(undefined)).proseStyle?.id, "style-novel-inner");
  assert.ok(!st.loadStorySchemeRepository().proseStyleSchemes.some(s => s.id === "style-natural"));
  assert.match(st.upgradeStoryProsePrompt("節奏舒緩，重視細小動作、感官變化和情緒遞進，避免突然跳轉關係。"), /一場只推進一點點/);
});
