// 在場的畫面：同一份錄音只出一期、刪掉的稿子不回來、記憶沒記完可以接著記、連按只算一次，還有幾個顯示。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import * as engine from "../../lib/interview-magazine-engine";
import * as store from "../../lib/interview-magazine-storage";
import * as types from "../../lib/interview-magazine-types";
import * as quote from "../../lib/interview-quote";
import * as projection from "../../lib/interview-magazine-memory";
import * as memory from "../../lib/memory-storage";
import { CharacterGoneError, CHARACTER_GONE_MESSAGE } from "../../lib/gone";
import { kvSet } from "../../lib/kv-db";

/* eslint-disable @typescript-eslint/no-explicit-any */
const FILE = "components/interview/interview-magazine-app.tsx";
const COVER = "components/interview/cover-title.tsx";
const people = [{ id: "a", name: "甲" }, { id: "b", name: "乙" }];
const identities = [{ id: "u", name: "小滿" }, { id: "v", name: "小明" }];
const AT = "2026-01-02T03:04:05.000Z";
const article = { title: "那一年", subtitle: "", body: ["風又起了"], qa: [], pullQuote: "", memorySummary: "甲聊了那一年" };
const say = (text: string) => engine.makeInterviewMessage("character", text, { kind: "answer", speakerCharacterId: "a", speakerName: "甲" });
const outro = () => engine.makeInterviewMessage("host", "感謝兩位。", { kind: "outro" });
const ask = () => engine.makeInterviewMessage("host", "你呢？", { kind: "question", target: "user" });

const draft = (extra: any = {}): any => ({
  id: "d", theme: "回家", characterIds: ["a"], characterNames: ["甲"], userIdentityId: "u", userName: "小滿",
  transcript: [say("那天下雨"), outro()], characterRounds: 3, status: "done", createdAt: AT, updatedAt: AT, ...extra,
});
const waiting = (extra: any = {}) => draft({ status: "awaiting_user", characterRounds: 1, transcript: [say("那天下雨"), ask()], ...extra });
const issue = (id: string, issueNumber: number, extra: any = {}): any => ({
  id, issueNumber, theme: "回家", characterIds: ["a"], characterNames: ["甲"], characterId: "a", characterName: "甲", userName: "小滿",
  transcript: [say("別的錄音")], article, createdAt: AT, updatedAt: AT, ...extra,
});

function start(...drafts: any[]) {
  for (const item of store.loadInterviewIssues()) projection.deleteInterviewMagazineProjectionEventForIssue(item.id);
  for (const { id } of people) memory.resetEventCounter(id);
  kvSet("ai_phone_interview_magazine_issues_v1", "[]");
  kvSet("ai_phone_interview_magazine_drafts_v1", "[]");
  drafts.forEach(store.saveInterviewDraft);
}

function open(options: any = {}) {
  const calls = { compose: 0, ask: 0, answer: 0 };
  const hidden = new Set<string>(options.hidden);
  const timers: (() => void)[] = [];
  const visible = (_: string, list: any[]) => list.filter(item => !hidden.has(item.id));
  const app = mountFile(FILE, options.part ?? "InterviewMagazineApp", {
    "@/lib/interview-magazine-storage": store, "@/lib/interview-magazine-types": types, "@/lib/interview-quote": quote, "@/lib/memory-storage": memory,
    "@/lib/interview-magazine-memory": { ...projection, ...options.projection },
    "@/lib/gone": { isCharacterGone: (id: string) => id === options.gone?.() },
    "@/lib/memory-summarizer": { maybeRunSummarization: async () => {} },
    "@/lib/app-styles": { appStyle: () => ({ id: "" }), savedAppStyle: () => ({ id: "" }) },
    "@/lib/character-storage": { loadCharacters: () => people },
    "@/lib/character-view": { visibleCharacters: visible, allHiddenIn: (_: string, ids: string[]) => ids.length > 0 && ids.every(id => hidden.has(id)) },
    "@/components/ui/use-character-view": { useVisibleCharacters: visible },
    "@/lib/desktop-config": { APP_PLAIN_DESCRIPTIONS: {} },
    "@/lib/settings-storage": { loadUserIdentities: () => identities, resolveUserIdentity: (id: string) => identities[id === "a" ? 0 : 1] },
    "@/lib/interview-magazine-engine": {
      ...engine,
      composeInterviewArticle: async (params: any) => {
        calls.compose += 1;
        await options.compose?.(calls.compose);
        const guests = params.characterIds.map((id: string) => ({ character: people.find(person => person.id === id) }));
        const guestNames = guests.map((guest: any) => guest.character.name);
        return { context: { guests, guestNames, guestListText: guestNames.join("、"), userName: "小滿", character: guests[0].character }, article };
      },
      generateHostOpening: async (_: string, ids: string[]) => ({ intro: "今天", question: "還好嗎", targetCharacterId: ids[0] }),
      generateHostQuestion: async (params: any) => { calls.ask += 1; return await options.ask?.(params) ?? { question: "後來呢", targetCharacterId: "a" }; },
      generateCharacterInterviewAnswer: async (params: any) => { calls.answer += 1; await options.answer?.(); return `${params.question}的答覆`; },
    },
  }, {
    document: { querySelector: () => null },
    window: { setTimeout: (run: () => void) => timers.push(run), clearTimeout: (id: number) => { timers[id - 1] = () => {}; }, matchMedia: () => ({ matches: Boolean(options.calm) }) },
  });
  const screen = (): any => app.render({ onClose: () => {} }).find(node => (node.type as any)?.name?.endsWith("Screen"))?.props;
  if (!options.part) screen();
  const resume = () => { const home = screen(); home.onOpenDraft(home.drafts[0]); screen(); return screen(); };
  return { calls, hidden, app, screen, resume, runTimers: () => timers.splice(0).forEach(run => run()) };
}
const later = () => { let go!: () => void; const wait = new Promise<void>(resolve => { go = resolve; }); return { go, wait }; };
const remembered = (id: string) => projection.loadInterviewMagazineProjectionEntries(id).length;
const drafts = () => store.loadInterviewDrafts();
const issues = () => store.loadInterviewIssues();

test("平常出刊：一期、一筆記憶、算一次、草稿收掉，不同的錄音各出各的", async () => {
  start(draft());
  const app = open();
  await app.resume().onWrap();
  assert.equal(app.screen().issue.article.title, "那一年");
  assert.deepEqual([issues().length, remembered("a"), memory.getEventCounter("a"), drafts().length, app.calls.compose], [1, 1, 1, 0, 1]);
  store.saveInterviewDraft(draft({ id: "other" }));
  await open().resume().onWrap();
  assert.deepEqual(issues().map(item => item.issueNumber).sort(), [1, 2]);
  assert.equal(memory.getEventCounter("a"), 2);
});

test("兩個畫面同時拿同一份錄音出刊：只留一期，記憶也只算一次", async () => {
  start(draft());
  const first = open(), second = open();
  await Promise.all([first.resume().onWrap(), second.resume().onWrap()]);
  assert.deepEqual([issues().length, remembered("a"), memory.getEventCounter("a")], [1, 1, 1]);
  assert.equal(first.screen().issue.id, second.screen().issue.id);
});

test("別處先出好的錄音再按出刊：直接翻開那一期，不再排一次", async () => {
  start(draft());
  const stale = open();
  const page = stale.resume();
  await open().resume().onWrap();
  await page.onWrap();
  assert.equal(stale.calls.compose, 0);
  assert.equal(stale.screen().issue.id, issues()[0].id);
});

test("排版中別處用掉了期號：這一期往後編，畫面上的期號也是剛讀到的", async () => {
  start(draft());
  const hold = later(), app = open({ compose: () => hold.wait });
  const page = app.resume();
  store.saveInterviewIssue(issue("x", 4));
  const done = page.onWrap();
  assert.equal(app.screen().issueNumber, 5);
  store.saveInterviewIssue(issue("y", 5));
  hold.go();
  await done;
  assert.equal(app.screen().issue.issueNumber, 6);
});

test("連按出刊只排一次；取消後可以再排", async () => {
  start(draft());
  const hold = later(), app = open({ compose: (time: number) => time === 1 ? hold.wait : undefined });
  const page = app.resume();
  const presses = [page.onWrap(), page.onWrap()];
  assert.equal(app.calls.compose, 1);
  app.screen().onBack();
  await app.screen().onWrap();
  hold.go();
  await Promise.all(presses);
  assert.deepEqual([app.calls.compose, issues().length], [2, 1]);
});

test("刊物存好、記憶沒記成：重試只補記憶，不多出一期也不多問模型", async () => {
  start(draft());
  let failed = false;
  const app = open({ projection: { recordInterviewMagazineProjectionEvent: (entry: any) => { if (!failed) { failed = true; throw new Error("寫入失敗"); } return projection.recordInterviewMagazineProjectionEvent(entry); } } });
  await app.resume().onWrap();
  assert.deepEqual([app.screen().composeFailed, app.screen().error, drafts().length], [true, "寫入失敗", 1]);
  await app.screen().onWrap();
  assert.deepEqual([issues().length, remembered("a"), memory.getEventCounter("a"), drafts().length, app.calls.compose], [1, 1, 1, 0, 1]);
});

test("補記憶之前角色刪掉了：不替他重建記憶", async () => {
  start(draft({ characterIds: ["a", "b"], characterNames: ["甲", "乙"] }));
  let failed = false, gone = "";
  const app = open({ gone: () => gone, projection: { recordInterviewMagazineProjectionEvent: (entry: any) => { if (!failed) { failed = true; throw new Error("寫入失敗"); } return projection.recordInterviewMagazineProjectionEvent(entry); } } });
  await app.resume().onWrap();
  gone = "b";
  await app.screen().onWrap();
  assert.deepEqual([issues().length, remembered("a"), remembered("b"), memory.getEventCounter("b")], [1, 1, 0, 0]);
});

test("稿子在別處刪了：離開不寫回去；又說了話或又打了字才另存，沒刪的照常存", async () => {
  start(waiting());
  const app = open();
  app.resume().onUserInputChange("還在想");
  app.screen(); app.runTimers();
  store.deleteInterviewDraft("d");
  app.screen(); app.runTimers();
  app.screen().onAbort();
  assert.deepEqual([drafts().length, app.screen().drafts.length], [0, 0]);

  start(waiting());
  const talking = open();
  talking.resume().onUserInputChange("後來就沒再見過");
  store.deleteInterviewDraft("d");
  await talking.screen().onSubmitUserAnswer();
  talking.screen();
  assert.equal(drafts().length, 1);
  assert.notEqual(drafts()[0].id, "d");
  assert.match(JSON.stringify(drafts()[0].transcript), /後來就沒再見過/);

  start(waiting());
  const normal = open();
  normal.resume().onAbort();
  assert.deepEqual(drafts().map(item => item.id), ["d"]);
});

test("稿子在別處刪了以後才打的字：另存一份取得回來，畫面和錄音室都提醒；只存一份，送出後提醒收掉", async () => {
  for (const leave of ["停手", "按離開", "直接關掉"]) {
    start(waiting());
    const app = open();
    app.resume();
    store.deleteInterviewDraft("d");
    app.screen().onUserInputChange("還沒講完");
    app.screen();
    if (leave === "停手") { app.runTimers(); assert.match(app.screen().error, /在別處刪掉或出刊了.*另存/, "還在打的時候就看得到"); assert.equal(app.screen().phase, "user"); }
    if (leave === "按離開") app.screen().onAbort(); else app.app.leave();
    assert.deepEqual(drafts().map(item => [item.userInput, item.status]), [["還沒講完", "awaiting_user"]], leave);
    assert.notEqual(drafts()[0].id, "d");
    const back = open(), page = back.resume();
    assert.deepEqual([page.userInput, page.messages.length], ["還沒講完", 2], leave);
    assert.match(page.error, /另存/, leave);
    await page.onSubmitUserAnswer();
    assert.deepEqual([back.screen().error, drafts().length, drafts()[0].error], ["", 1, ""]);
  }
  // 另存的那份也被刪了、之後沒再打字：不再寫回來
  start(waiting());
  const again = open();
  again.resume();
  store.deleteInterviewDraft("d");
  again.screen().onUserInputChange("還沒講完"); again.screen(); again.runTimers(); again.screen();
  store.deleteInterviewDraft(drafts()[0].id);
  again.screen().onAbort();
  assert.equal(drafts().length, 0);
});

test("提醒畫在實錄下面；沒有事的時候不出現", () => {
  const page = (error: string) => JSON.stringify(open({ part: "InterviewScreen" }).app.render({ theme: "回家", characters: people, messages: [say("那天下雨"), ask()], phase: "user", pendingLabel: "", userInput: "", error, canContinue: false, composeFailed: false, canWrap: true, maxCharacterTurns: 3, scrollRef: { current: null } }));
  assert.match(page("已經另存"), /interview-notice.*已經另存/);
  assert.doesNotMatch(page(""), /interview-notice/);
  const room = open({ part: "HomeScreen" }).app;
  const props = (error: string) => ({ issues: [], drafts: [waiting({ error })], nextIssueNumber: 1, scrollMemory: { current: 0 } });
  (room.render(props("")).find(node => node.props.footer)!.props.footer as any).props.children[0].props.onClick();
  assert.match(JSON.stringify(room.render(props("已經另存"))), /已經另存/);
  assert.match(JSON.stringify(room.render(props(""))), /錄製已儲存/);
});

test("排版時別處把草稿最後一句換掉、句數一樣：草稿留著，之後出得了刊；沒換過的照舊收掉", async () => {
  const other = () => engine.makeInterviewMessage("user", "先別刊出", { kind: "answer" });
  for (const change of [(last: any) => ({ ...last, content: "先別刊出" }), other]) {
    start(waiting({ transcript: [say("那天下雨"), engine.makeInterviewMessage("user", "可以刊", { kind: "answer" })] }));
    const hold = later(), app = open({ compose: () => hold.wait });
    const done = app.resume().onWrap();
    const copy = drafts()[0];
    store.saveInterviewDraft({ ...copy, transcript: [copy.transcript[0], change(copy.transcript[1])] });
    hold.go();
    await done;
    assert.equal(issues().length, 1);
    assert.equal(drafts()[0]?.transcript.at(-1)?.content, "先別刊出");
    await open().resume().onWrap();
    assert.deepEqual([issues().length, drafts().length], [2, 0]);
  }
  // 別處存的是比較早的版本，裡面的話這一期都有：照舊收掉
  start(draft());
  const hold = later(), app = open({ compose: () => hold.wait });
  const done = app.resume().onWrap();
  store.saveInterviewDraft({ ...drafts()[0], transcript: drafts()[0].transcript.slice(0, 1) });
  hold.go(); await done;
  assert.equal(drafts().length, 0);
});

test("排版中把稿子刪了：不出刊、不記憶，用原本的錯誤提示說明", async () => {
  start(draft());
  const hold = later(), app = open({ compose: () => hold.wait });
  const done = app.resume().onWrap();
  store.deleteInterviewDraft("d");
  hold.go();
  await done;
  assert.deepEqual([issues().length, remembered("a"), drafts().length], [0, 0, 0]);
  assert.match(app.screen().error, /已經刪掉了/);
});

test("排版中離開又接著錄：多錄的話不會跟著草稿一起收掉", async () => {
  start(waiting());
  const hold = later(), left = open({ compose: () => hold.wait });
  const done = left.resume().onWrap();
  left.screen();
  left.app.leave();
  const back = open();
  back.resume().onUserInputChange("我還沒說完");
  await back.screen().onSubmitUserAnswer();
  back.screen();
  hold.go();
  await done;
  assert.match(JSON.stringify(drafts()), /我還沒說完/);
});

test("連按送出只問一次，慢回來的問題後面只接一個答覆；下一輪照常", async () => {
  start(waiting());
  const hold = later();
  let slow = true;
  const app = open({ ask: async () => { if (slow) { slow = false; await hold.wait; } } });
  app.resume().onUserInputChange("明天");
  const page = app.screen();
  const presses = [page.onSubmitUserAnswer(), page.onSubmitUserAnswer()];
  hold.go();
  await Promise.all(presses);
  assert.equal(app.calls.answer, 1);
  assert.equal(app.screen().messages.filter((message: any) => message.role === "user").length, 1);
  app.screen().onUserInputChange("後天");
  await app.screen().onSubmitUserAnswer();
  assert.equal(app.calls.answer, 2);
  assert.equal(app.screen().messages.filter((message: any) => message.role === "user").length, 2);
});

test("角色在等的時候被刪：錄音和出刊都顯示原因，不寫入", async () => {
  start(waiting());
  const gone = () => { throw new CharacterGoneError(); };
  const app = open({ answer: gone });
  app.resume().onUserInputChange("明天");
  await app.screen().onSubmitUserAnswer();
  assert.deepEqual([app.screen().phase, app.screen().error], ["error", CHARACTER_GONE_MESSAGE]);
  start(draft());
  const press = open({ compose: gone });
  await press.resume().onWrap();
  assert.deepEqual([press.screen().composeFailed, press.screen().error], [true, CHARACTER_GONE_MESSAGE]);
  assert.deepEqual([issues().length, remembered("a"), drafts().length], [0, 0, 1]);
});

test("錄完才斷線：重開停在重試出刊；輪到自己時提前結稿失敗，還回得去作答", async () => {
  const offline = () => { throw new Error("斷線"); };
  start(draft());
  const app = open({ compose: offline });
  await app.resume().onWrap();
  app.screen().onAbort();
  const again = open().resume();
  assert.deepEqual([again.phase, again.composeFailed, again.canContinue, again.error], ["error", true, false, "斷線"]);

  start();
  const live = open({ compose: offline });
  live.screen().onNewIssue();
  live.screen().onThemeChange("明天");
  await live.screen().onStart();
  live.screen().onUserInputChange("打了一半");
  await live.screen().onWrap();
  await live.screen().onContinue();
  assert.deepEqual([live.screen().phase, live.screen().userInput], ["user", "打了一半"]);
});

test("打到一半的字停手後會存，不是每個字都存", () => {
  start(waiting());
  const app = open();
  app.resume().onUserInputChange("今天\n好冷");
  app.screen();
  assert.equal(drafts()[0].userInput, "");
  app.runTimers();
  assert.equal(open().resume().userInput, "今天\n好冷");
  // IZ01 存過又整個刪掉：也存成空的，下次打開舊的字不回來
  app.screen().onUserInputChange("");
  app.screen();
  app.runTimers();
  assert.equal(drafts()[0].userInput, "");
});

test("受訪身分：沒自己選就跟著嘉賓換，自己選過的不動；稿子上已刪的身分照留", () => {
  start();
  for (const picked of [false, true]) {
    const app = open();
    app.screen().onNewIssue();
    if (picked) app.screen().onUserIdentityChange("u");
    app.screen().onCharacterToggle("b");
    assert.equal(app.screen().selectedUserIdentityId, "u", "多加一位，原本那位還在就不換");
    app.screen().onCharacterToggle("a");
    assert.equal(app.screen().selectedUserIdentityId, picked ? "u" : "v");
  }
  start(draft({ userIdentityId: "old", userName: "小雨" }));
  open().resume().onAbort();
  assert.deepEqual([drafts()[0].userIdentityId, drafts()[0].userName], ["old", "小雨"]);
});

test("隱藏的角色：只記一位的舊刊也不列，選過又隱藏的不會帶進錄音", async () => {
  start();
  store.saveInterviewIssue(issue("old", 4, { characterIds: undefined }));
  assert.equal(open().screen().issues.length, 1);
  assert.equal(open({ hidden: ["a"] }).screen().issues.length, 0);
  const app = open();
  app.screen().onNewIssue();
  app.screen().onCharacterToggle("b");
  app.hidden.add("a");
  assert.deepEqual(app.screen().selectedCharacterIds, ["b"]);
  app.screen().onThemeChange("明天");
  await app.screen().onStart();
  app.screen();
  assert.deepEqual(drafts()[0].characterIds, ["b"]);
});

test("首頁的下一期、內頁引言、整段字串的正文", () => {
  const home = (nextIssueNumber: number) => JSON.stringify(open({ part: "HomeScreen" }).app.render({ issues: [], drafts: [], nextIssueNumber, scrollMemory: { current: 0 } }));
  assert.match(home(1), /策劃第一期/);
  assert.match(home(5), /策劃第五期/);
  const page = (extra: any) => open({ part: "ArticleScreen" }).app.render({ issue: issue("i", 1, { transcript: [say("我不願意去看房子。")], article: { ...article, ...extra } }) });
  assert.ok(page({ qa: [{ q: "好嗎", a: "我不願意去看房子。" }] }).some(node => node.type === "blockquote"));
  assert.ok(!page({}).some(node => node.type === "blockquote"));
  assert.ok(page({ body: "整段正文" }).some(node => node.type === "p" && node.props.children === "整段正文"));
});

test("關掉動效時錄音直接跳到底，平常才平滑", () => {
  for (const calm of [false, true]) {
    start(waiting());
    const app = open({ calm }), moves: any[] = [];
    app.resume().scrollRef.current = { scrollHeight: 9, closest: () => null, scrollTo: (move: any) => moves.push(move) };
    app.screen().onUserInputChange("好");
    void app.screen().onSubmitUserAnswer();
    app.screen();
    assert.equal(moves[0].behavior, calm ? "auto" : "smooth");
  }
});

test("封面的字：只拿掉包住整句的引號，沒有斷詞功能也不切壞表情", () => {
  const shown = (text: string) => mountFile(COVER, "CoverQuote").render({ text, quoted: false })[0].props["aria-label"];
  for (const [text, clean] of [["「他」是誰", "「他」是誰"], ["「甲」和「乙」", "「甲」和「乙」"], ["「走吧」", "走吧"], ["「『走吧』」", "走吧"], ["“走吧”", "走吧"], ["「走吧", "走吧"], ["走吧」", "走吧"], ["「「他」是誰」", "「他」是誰"]]) assert.equal(shown(text), clean);
  const title = mountFile(COVER, "CoverTitle", {}, { Intl: {} });
  for (const face of ["🍁", "👍🏽", "👩‍🍳", "🇹🇼"]) for (let count = 4; count < 12; count += 1) {
    const lines = title.render({ text: face.repeat(count) }).filter(node => node.type === "span").map(node => node.props.children as string);
    assert.ok(lines.length > 0);
    for (const line of lines) assert.equal(line.replaceAll(face, ""), "");
  }
});

test("還有字沒送出就結稿：先跳確認；取消字還在、沒出刊；確認才出刊。沒有字就照舊直接結稿", async () => {
  start(waiting());
  const app = open();
  const dialog = () => app.app.render({ onClose: () => {} }).find(node => node.props.onConfirm)?.props as any;
  app.resume().onUserInputChange("還在想");
  await app.screen().onWrap();
  assert.ok(dialog()); assert.equal(app.calls.compose, 0);
  dialog().onCancel();
  assert.deepEqual([app.screen().userInput, app.screen().phase, issues().length, app.calls.compose], ["還在想", "user", 0, 0]);
  await app.screen().onWrap();
  dialog().onConfirm(); await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual([issues().length, app.calls.compose], [1, 1]);
  start(waiting());
  const plain = open();
  await plain.resume().onWrap();
  assert.deepEqual([issues().length, plain.calls.compose], [1, 1]);
});
