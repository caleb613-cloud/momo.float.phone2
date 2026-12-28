// 群聊複查（12/28）畫面和私下找她：停止、代付、通話、建群、路人、群後私訊。原元件搭假的 hooks 真的跑一遍處理函式
import { newChar } from "./helpers/memory-kit";
import { localFn } from "./helpers/local-fn";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as storage from "../../lib/chat-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import * as extras from "../../lib/group-extras";
import { aftertalkPromptFor, planAftertalk, setAftertalkOn } from "../../lib/group-aftertalk";
import { isGroupContinuation } from "../../lib/group-continue";
import { lastSpokeAt } from "../../lib/group-now";
import { buildMemberPrivateSection } from "../../lib/group-private-gap";
import { shareTopicsToMembers } from "../../lib/group-topic-share-runner";
import { loadMemoryEntriesByType } from "../../lib/memory-storage";
import { parseAIResponse } from "../../lib/rich-message-parser";

type Any = any;
/** 只展開這個元件自己畫的，按鈕的處理函式直接叫 */
function mount(file: string, name: string, imports: Record<string, Any>, env: Record<string, Any> = {}) {
  const slots: Any[] = [];
  let cursor = 0;
  const effects: (() => void)[] = [];
  const react = {
    useCallback: (fn: Any) => fn, useMemo: (fn: Any) => fn(),
    useState(first: Any) { const i = cursor++; if (!(i in slots)) slots[i] = typeof first === "function" ? first() : first; return [slots[i], (next: Any) => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }]; },
    useRef(first: Any) { return slots[cursor++] ??= { current: first }; },
    useEffect(fn: Any, deps?: Any[]) {
      const i = cursor++, old = slots[i];
      if (old && deps && deps.every((item, k) => Object.is(item, old.deps[k]))) return;
      effects.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
    },
  };
  const jsx = (type: Any, props: Any) => ({ type, props });
  const modules: Record<string, Any> = { react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" }, ...imports };
  const blank = new Proxy({}, { get: () => () => {} });
  const js = ts.transpileModule(readFileSync(`components/chat/${file}`, "utf8"), { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const out: Record<string, Any> = {};
  Function("exports", "require", ...Object.keys(env), js)(out, (id: string) => modules[id] ?? blank, ...Object.values(env));
  return {
    render(props: Any): Any[] {
      cursor = 0;
      const nodes: Any[] = [];
      const walk = (node: Any): void => { if (Array.isArray(node)) node.forEach(walk); else if (node?.props) { nodes.push(node); walk(node.props.children); } };
      const root = out[name](props);
      for (const run of effects.splice(0)) run();
      walk(root);
      return nodes;
    },
    close() { for (const slot of slots) slot?.cleanup?.(); },
  };
}

function call(type: "voice" | "video", { hold = false, last = "" } = {}) {
  const wrote: string[] = [], timers = new Map<Any, number>();
  let heard = 0, asked = 0, stt: Any, press: Any, ended = 0, nodes: Any[] = [];
  const later = (fn: Any, ms: number) => { timers.set(fn, ms); return fn; }, clear = (fn: Any) => timers.delete(fn);
  const view = mount("group-call-screen.tsx", "GroupCallScreen", {
    "@/lib/chat-storage": { loadChatMessages: () => last ? [{ role: "user", content: last }] : [], pushChatMessage: (m: Any) => { wrote.push(m.content); return { ...m, id: `m${wrote.length}` }; }, getLatestCharacterStateValues: () => [], resolveChatUserAvatar: () => null },
    "@/lib/settings-storage": { resolveUserIdentity: () => ({ name: "小晴" }) },
    "@/lib/rich-message-parser": { parseAIResponse },
    "@/lib/group-chat-engine": { generateGroupChatCompletion: async () => { asked += 1; return []; } },
    "@/lib/stt-cloud": { isCallRecordingSupported: () => hold, resolveCloudSttConfig: () => ({}) },
    "@/lib/stt-service": { createSTTSession: (on: Any) => { stt = on; return { isSupported: true, start: () => { heard += 1; }, abort() {} }; } },
    "./voice-input-platform": { isIOSDevice: () => false, isAndroidBrowser: () => false },
    "./use-hold-to-talk": { useHoldToTalk: (on: Any) => { press = on; return { recState: "idle", pressHandlers: {} }; } },
  }, { setTimeout: later, clearTimeout: clear, setInterval: later, clearInterval: clear, window: {}, navigator: {} });
  const draw = () => { nodes = view.render({ session: { id: "g", contactId: "g" }, characters: [{ id: "a", name: "甲" }], type, initiator: "character", initiatorName: "甲", onEnd: () => { ended += 1; } }); };
  const press1 = (label: string) => { nodes.find(node => node.props["aria-label"] === label || node.props.className?.includes?.(label)).props.onClick(); draw(); };
  const fire = (ms: number) => { for (const [fn, at] of [...timers]) if (at === ms) { timers.delete(fn); fn(); } };
  draw(); press1("ui-call-btn-success");
  return { wrote, fire, draw, press1, close: view.close, stt: () => stt, hold: () => press, heard: () => heard, asked: () => asked, node: (label: string) => nodes.find(node => node.props["aria-label"] === label) };
}

test("群通話：靜音、切文字後不再開始聽，沒動過的照常重聽；掛斷後才轉好的不送", () => {
  for (const type of ["voice", "video"] as const) {
    for (const [button, times] of [["ui-call-btn-muted", 1], ["切換到文字輸入", 1], ["", 2]] as const) {
      const p = call(type);
      p.fire(500); p.stt().onNoSpeech(); p.draw();
      if (button) p.press1(button);
      p.fire(300);
      assert.equal(p.heard(), times, `${type} ${button}`);
    }
    for (const hang of [true, false]) {
      const p = call(type, { hold: true });
      p.hold().onRecordingStart(); p.draw(); p.hold().onTranscribeStart(); p.draw();
      if (hang) p.press1("結束通話");
      p.hold().onTranscript("晚到的話");
      assert.deepEqual([p.asked(), p.wrote.includes("晚到的話")], hang ? [0, false] : [1, true]);
    }
  }
});

test("群通話紀錄：開頭只跟真的開頭去重；沒按掛斷就離開也有結束；連按只記一次", () => {
  const start = "[我向群聊發起了語音通話]", begins = (last: string) => call("voice", { last }).wrote.filter(text => text === start).length;
  assert.deepEqual([begins("她昨天發起了語音通話嗎？"), begins(start)], [1, 0]);
  const ends = (p: { wrote: string[] }) => p.wrote.filter(text => text.startsWith("[我結束通話了群語音通話](時長 ")).length;
  const left = call("voice"); left.close(); assert.equal(ends(left), 1);
  const twice = call("voice", { hold: true }), hang = twice.node("結束通話").props.onClick;
  hang(); hang(); twice.draw(); twice.close(); assert.equal(ends(twice), 1);
});

test("建群：連按只建一次；選好的人在別處被刪，不夠兩位就回去重選，夠的只帶還在的", () => {
  const people = ["甲", "乙", "丙"].map((name, i) => ({ id: `p${i}`, name }));
  const run = (pick: number, left: number, presses: number) => {
    let list = people; const made: string[][] = [];
    const view = mount("group-create-modal.tsx", "GroupCreateModal", {
      "@/lib/chat-storage": { loadChatContacts: () => people.map(item => ({ characterId: item.id })) },
      "@/lib/character-storage": { loadCharacters: () => list }, "@/lib/character-view": { orderCharacters: (items: Any) => items },
      "@/lib/settings-storage": { resolveUserIdentity: () => ({ name: "小晴" }) },
    });
    const show = () => view.render({ onCreate: (_: string, ids: string[]) => made.push(ids), onClose() {} });
    for (const node of show().filter(item => item.props.className === "chat-contact-item").slice(0, pick)) node.props.onClick();
    show().find(item => item.props.className?.includes?.("ui-btn-success")).props.onClick();
    const button = show().find(item => item.props.children === "建立").props.onClick;
    list = people.slice(0, left);
    for (let i = 0; i < presses; i += 1) button();
    return [made, show().some(item => item.props.children === "選擇群成員")];
  };
  assert.deepEqual(run(2, 3, 2), [[["p0", "p1"]], false]);
  assert.deepEqual(run(2, 1, 1), [[], true]);
  assert.deepEqual(run(3, 2, 1), [[["p0", "p1"]], false]);
});

test("路人頭像：換人、又選一張、按取消，晚讀完的舊圖都不放；一般選圖照常", async () => {
  const session = { id: "g", isGroup: true, groupExtras: ["一", "二"].map((name, i) => ({ id: `extra_${i}`, name, intro: "" })) };
  const editor = () => {
    const ready: ((url: string) => void)[] = [];
    const view = mount("group-extras-section.tsx", "GroupExtrasSection", { "@/lib/group-extras": extras, "@/lib/chat-storage": storage });
    const show = () => view.render({ session, accent: "", pickAvatar: () => new Promise(resolve => ready.push(resolve as never)) });
    return {
      ready, edit: () => show().find(node => node.props.style?.paddingLeft === 72).props.onClick(),
      pick: () => show().find(node => node.props.type === "file").props.onChange({ target: { files: [{}] } }) as Promise<void>,
      press: (text: string) => show().find(node => node.props.children === text).props.onClick(),
      image: () => show().find(node => node.props.className === "group-extra-face").props.children.props.src,
    };
  };
  const plain = editor(); plain.edit(); const wait = plain.pick(); plain.ready[0]("圖"); await wait; assert.equal(plain.image(), "圖");
  const other = editor(); other.edit(); const late = other.pick(); other.edit(); other.ready[0]("一的圖"); await late; assert.equal(other.image(), undefined);
  const twice = editor(); twice.edit(); const [a, b] = [twice.pick(), twice.pick()]; twice.ready[1]("新"); await b; twice.ready[0]("舊"); await a; assert.equal(twice.image(), "新");
  const again = editor(); again.edit(); const gone = again.pick(); again.press("取消"); again.edit(); again.ready[0]("舊"); await gone; assert.equal(again.image(), undefined);
});

test("聊天室：圍觀、禁言也能停止；收回的代付不結、不在群裡的名字不能碰錢", () => {
  const submit = (isGenerating: boolean, inputLocked: boolean) => {
    const did: string[] = [];
    // 線上輸入列的那一個（檔案裡第一個）
    const code = /const handleSubmit = (\(\) => \{[\s\S]*?\n    \});/.exec(readFileSync("components/chat/chat-room.tsx", "utf8"))![1];
    const env = { inputLocked, isGenerating, composingRef: { current: false }, readDraft: () => "早", clearDraft() {}, onClosePanels() {},
      onStopGeneration: () => did.push("停"), onSendText: () => did.push("送") };
    Function(...Object.keys(env), `return (${code})`)(...Object.values(env))();
    return did.join();
  };
  assert.deepEqual([submit(true, true), submit(true, false), submit(false, true), submit(false, false)], ["停", "停", "", "送"]);
  const groupCharacters = [{ id: "a", name: "甲" }], session = { id: "g", isGroup: true };
  const pay = (name: string, isRetracted = false, id?: string) => {
    let settled = 0;
    localFn("components/chat/chat-room.tsx", "handleGroupPaymentRequestAction", { session, groupCharacters, userIdentity: { name: "小晴" }, getMsgSender: () => "小晴", setMessages() {}, updateMessageMediaData() {}, buildAssistantActionEditMeta: () => ({}), pushChatMessage: (m: Any) => m,
      messages: [], findGroupMoney: () => isRetracted ? undefined : { id: "m", role: "user", mediaType: "payment_request", mediaData: { status: "pending" } }, settleShoppingPaymentRequest: () => { settled += 1; } })("accept", name, "小晴", [], id);
    return settled;
  };
  assert.deepEqual([pay("甲"), pay("甲", true), pay("路過的")], [1, 0, 0]);
  // 回覆途中改了名的本人照算；跟成員同名的路人不算
  assert.deepEqual([pay("改了名", false, "a"), pay("甲", false, "extra")], [1, 0]);
  const claim = (name: string) => {
    let claimed = 0;
    localFn("components/chat/chat-room.tsx", "handleGroupMoneyAction", { session, groupCharacters, messages: [], findGroupMoney: () => ({ id: "m" }), moneySenderOf: () => "小晴", moneyEligibleCount: () => 1, claimRedPacket: () => { claimed += 1; return null; } })("red_packet", true, name);
    return claimed;
  };
  assert.deepEqual([claim("甲"), claim("路過的")], [1, 0]);
});

const NOW = (() => { const d = new Date(); d.setHours(12, 30, 0, 0); return d.getTime(); })();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
function talk(count = 13) {
  const { id, sid } = newChar({ name: "甲" }), first = loadCharacters().find(item => item.id === id)!;
  saveCharacters([first, { ...first, id: `${id}b`, name: "乙" }]);
  const g = storage.createGroupSession("飯友", [id, `${id}b`]);
  const said = Array.from({ length: count }, (_, i) => storage.pushChatMessage({ sessionId: g.id, createdAt: ago(15 + count - i), content: `第${i}句`, ...(i < 3 ? { role: "user" } : { role: "assistant", senderCharacterId: id, senderName: "甲" }) } as never));
  storage.saveChatSessions(storage.loadChatSessions().map(item => item.id === g.id ? { ...item, updatedAt: ago(15) } : item));
  setAftertalkOn(id, true);
  return { id, sid, g, said };
}

test("群後私訊：組提示的途中關掉、改圍觀、收回，都照現在的；內心不算一則；欠回覆的那句隔再多通知也看得到", async () => {
  const prompt = async (s: ReturnType<typeof talk>, change: () => void) => { const plan = planAftertalk(NOW)!; assert.ok(plan); const wait = aftertalkPromptFor(plan, NOW); change(); return wait; };
  let s = talk(); assert.match(await prompt(s, () => {}), /第5句/);
  s = talk(); const text = await prompt(s, () => { storage.retractChatMessage(s.said[5].id); });
  assert.ok(text.includes("第6句") && !text.includes("第5句"));
  s = talk(); assert.equal(await prompt(s, () => setAftertalkOn(s.id, false)), "");
  s = talk(); assert.equal(await prompt(s, () => storage.saveChatSessions(storage.loadChatSessions().map(item => item.id === s.g.id ? { ...item, isSpectator: true } : item))), "");
  s = talk(12); storage.updateChatMessage(s.said[4].id, { content: "[內心]沒說出口[/內心]" }); assert.equal(planAftertalk(NOW), null);
  s = talk(); storage.pushChatMessage({ sessionId: s.sid, role: "user", content: "你在嗎", createdAt: ago(300) });
  for (let i = 0; i < 45; i += 1) storage.pushChatMessage({ sessionId: s.sid, role: "system", content: "通知", createdAt: ago(200 - i) });
  assert.equal(planAftertalk(NOW), null);
});

test("群話題收進成員記憶：途中刪群、退群就不存；都在的照存", async () => {
  const box = { id: "b", title: "爬山", summary: "約好週末去爬山", tags: [], from: ago(60), to: ago(50), count: 100, createdAt: ago(1) };
  for (const change of ["none", "gone", "left"]) {
    const s = talk(), drop = (item: storage.ChatSession) => change === "left" && item.id === s.g.id ? { ...item, participantIds: [`${s.id}b`] } : item;
    const wait = shareTopicsToMembers({ id: s.g.id, name: "飯友" }, [s.id], [box]);
    if (change !== "none") storage.saveChatSessions(storage.loadChatSessions().filter(item => change !== "gone" || item.id !== s.g.id).map(drop));
    assert.equal(await wait, change === "none" ? 1 : 0, change);
    assert.equal((await loadMemoryEntriesByType(s.id, "long_term")).length, change === "none" ? 1 : 0);
  }
});

test("沒被看到就收回的不擋續聊；未來的時間不當成剛聊過、還醒著；路人滿了不說新增成功", async () => {
  const turn = (role: string, over = {}) => ({ role, createdAt: ago(5), ...over }) as never;
  assert.equal(isGroupContinuation([turn("assistant"), turn("user", { isRetracted: true, retractedUnseen: true })]), true);
  assert.equal(isGroupContinuation([turn("assistant"), turn("user"), turn("user", { isRetracted: true, retractedUnseen: true })]), false);
  assert.equal(isGroupContinuation([turn("assistant"), turn("user", { isRetracted: true })]), false);
  const gap = (lastAt: number) => buildMemberPrivateSection({ userName: "小晴", entries: [], lastAt, nowMs: NOW });
  assert.doesNotMatch(gap(NOW + 86_400_000), /空窗期|剛私聊過/);
  assert.match(gap(NOW + 5_000), /不到 1 小時前/);
  const spoke = [{ role: "assistant", senderCharacterId: "a", createdAt: ago(3) }, { role: "assistant", senderCharacterId: "a", createdAt: ago(-1440) }] as never;
  assert.equal(lastSpokeAt(spoke, NOW).get("a"), NOW - 180_000);

  const s = talk(), names = Array.from({ length: 7 }, (_, i) => ({ id: `extra_${i}`, name: `路${i}`, intro: "" }));
  const set = (list: Any[]) => storage.saveChatSessions(storage.loadChatSessions().map(item => item.id === s.g.id ? { ...item, groupExtras: list } : item));
  const { setModel } = await import("./helpers/memory-kit");
  for (const full of [false, true]) {
    set(names);
    setModel(() => { if (full) set([...names, { id: "extra_x", name: "後來的", intro: "" }]); return "旅人｜住附近"; });
    const { added, error } = await extras.suggestGroupExtras(storage.loadChatSessions().find(item => item.id === s.g.id)!);
    const there = storage.loadChatSessions().find(item => item.id === s.g.id)!.groupExtras!.some(item => item.name === "旅人");
    assert.deepEqual([added, there, Boolean(error)], full ? [0, false, true] : [1, true, false]);
  }
});

test("群裡收回的代付：找不到可以結的那筆", async () => {
  const { isMoneyOpen } = await import("../../lib/chat-money");
  const card = { id: "m", role: "user", mediaType: "payment_request", mediaData: { status: "pending" } };
  assert.equal(isMoneyOpen(card as never), true);
  assert.equal(isMoneyOpen({ ...card, isRetracted: true } as never), false);
});
