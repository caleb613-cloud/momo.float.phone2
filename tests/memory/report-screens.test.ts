// 查錯報告裡看得到畫面的幾項：沒收到就說沒收到、可以再試、同一局只記一次、不拿不相關的群（假 API）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { TRUTH_OR_DARE_GAME_HTML as HTML } from "../../lib/game-builtin-html";
import { storyPhoneGroup } from "../../lib/story-phone-group";
import { isRepeatedReply, type ThreadsReply } from "../../lib/threads-client";
import { isRecapStale, isRecapUnchecked, LEDGER_RECAPS_KEY, recapCacheKey, summarizeMonth } from "../../lib/ledger";
import { kvSet } from "../../lib/kv-db";
import { generateReadingChat } from "../../lib/reading-engine";
import type { ChatSession } from "../../lib/chat-storage";

/** 會記住內容的假畫面：每個 id 一個元素 */
function boot(host: Record<string, unknown>) {
  const els: Record<string, any> = {};
  const make = (): any => {
    const on: Record<string, () => void> = {}, kids: Record<string, any> = {};
    return { on, kids, textContent: "", innerHTML: "", className: "", style: {}, dataset: {}, clientWidth: 300, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, appendChild() {}, remove() { this.removed = true; }, addEventListener(k: string, f: () => void) { on[k] = f; }, querySelector(s: string) { return kids[s] ??= make(); }, querySelectorAll: () => [] };
  };
  const doc = { getElementById: (id: string) => els[id] ??= make(), createElement: make, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, body: make(), documentElement: make() };
  const script = HTML.slice(HTML.lastIndexOf("<script>") + 8, HTML.lastIndexOf("</script>"));
  const at = script.lastIndexOf("init();"), win: any = { addEventListener() {}, AiPhoneGame: { saveGame: async () => undefined, getRoleLightPackage: async () => ({ messages: [] }), ...host } };
  new Function("window", "document", "requestAnimationFrame", "setTimeout", `${script.slice(0, at)}window.__t={S,renderCharAnswer,commitSilently,buildSummary,writeMemory,charReact};${script.slice(at + 7)}`)(win, doc, () => 0, () => 0);
  const t = win.__t;
  Object.assign(t.S, { player: { name: "小禾" }, chosen: [{ id: "a", name: "阿澈" }], seats: [{ type: "me", name: "小禾" }, { type: "char", id: "a", name: "阿澈" }], eventId: "tod_1" });
  return { t, els };
}

test("真心話：沒收到回答不編台詞，可以再試；跳過就不進回顧和記憶", async () => {
  let fail = true, calls = 0;
  const { t, els } = boot({ callLLM: async () => { calls += 1; if (fail) throw new Error("x"); return { content: "我怕黑。" }; } });
  const him = t.S.seats[1];
  await t.renderCharAnswer(him, "truth", "你怕什麼");
  assert.match(els.answerArea.kids[".body"].innerHTML, /這句沒有傳過來[^]*再試一次/);
  assert.equal(calls, 1, "失敗不自己多打");
  assert.doesNotMatch(HTML, /本來是不打算告訴別人的|哦——這個回答有意思/);
  assert.equal(await t.charReact(him, him, "truth", "q", "a"), "");
  t.commitSilently(him, "truth", "你怕什麼", "", "", "");
  assert.equal(t.S.log.length, 0);
  fail = false;
  await t.renderCharAnswer(him, "truth", "你怕什麼");
  assert.match(els.answerArea.kids[".body"].innerHTML, /我怕黑。/);
  t.commitSilently(him, "truth", "你怕什麼", "我怕黑。", "", "");
  assert.match(t.buildSummary(), /一共 1 個回合[^]*我怕黑/);
});

test("寫記憶失敗：不說已經記住，再試一次用同一個編號，成功才算", async () => {
  let fail = true; const sent: any[] = [];
  const { t, els } = boot({ recordGameEvent: async (r: unknown) => { sent.push(r); if (fail) throw new Error("x"); return { ok: true }; } });
  await t.writeMemory();
  assert.match(els.memoNote.innerHTML, /還沒寫進[^]*再試一次/); assert.doesNotMatch(els.memoNote.textContent, /已把/); assert.equal(t.S.recorded, false);
  fail = false; await t.writeMemory();
  assert.match(els.memoNote.textContent, /已把今晚寫進 阿澈 的記憶/); assert.equal(t.S.recorded, true);
  assert.deepEqual(sent.map(r => r.eventId), ["tod_1", "tod_1"]);
});

test("劇情小手機：只接成員都在的群或這段劇情自己選的，不拿第一個群頂替", () => {
  const g = (id: string, ...participantIds: string[]) => ({ id, isGroup: true, participantIds }) as unknown as ChatSession;
  const list = [g("x", "z"), g("y", "a", "b", "c")], story = { id: "s1", characterIds: ["a", "b"] };
  assert.equal(storyPhoneGroup(story, list, null)?.id, "y");
  assert.equal(storyPhoneGroup(story, [list[0]], null), null);
  assert.equal(storyPhoneGroup(story, list, { storyGroupId: "s1", sessionId: "x" })?.id, "x");
  assert.equal(storyPhoneGroup(story, list, { storyGroupId: "s0", sessionId: "x" })?.id, "y", "換一段劇情就不沿用");
});

test("脆：同一位緊接著回一樣的不重複放；別人剛好說一樣、隔了一則再說都可以", () => {
  const r = (characterId: string, text: string, postId = "p") => ({ id: characterId + text, postId, characterId, characterName: "", text, createdAt: "" }) as unknown as ThreadsReply;
  const list = [r("a", "下次一起去。")];
  assert.equal(isRepeatedReply(list, r("a", "下次一起去")), true);
  assert.equal(isRepeatedReply(list, r("b", "下次一起去。")), false);
  assert.equal(isRepeatedReply(list, r("a", "下次一起去。", "q")), false);
  assert.equal(isRepeatedReply([...list, r("a", "我訂位")], r("a", "下次一起去。")), false);
  assert.equal(isRepeatedReply([r("a", "😂")], r("a", "👍")), false);
});

test("舊的月底回顧沒記金額：說對不出來，不亂說帳改過", () => {
  kvSet(LEDGER_RECAPS_KEY, JSON.stringify({ [recapCacheKey("2026-12", "c")]: { text: "支出100元", at: "" } }));
  assert.equal(isRecapUnchecked("2026-12", "c"), true);
  assert.equal(isRecapStale("2026-12", "c", summarizeMonth([], "2026-12"), 0), false);
  assert.equal(isRecapUnchecked("2026-12", "d"), false);
});

test("共讀沒有 API：說明原因，不是安靜地沒回", async () => {
  const { id, sid } = newChar();
  const { saveApiConfigs, loadApiConfigs } = await import("../../lib/settings-storage");
  const before = loadApiConfigs(); saveApiConfigs([]);
  try { await assert.rejects(generateReadingChat({ id: sid } as ChatSession, { title: "書" } as never, { chapterTitle: "一", chapterContent: "x", annotations: [] } as never, id), /API 設定/); }
  finally { saveApiConfigs(before); }
});
