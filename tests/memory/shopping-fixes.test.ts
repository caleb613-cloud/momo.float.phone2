// 購物、黑市查錯（高）：沒有訂單不扣角色的錢、清空後不寫回、單子和草稿不會被擠掉、小劇場的結果只寫進原本那一場（假模型、假雲端）
import { newChar } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as engine from "../../lib/black-market-scene-engine";
import * as bm from "../../lib/black-market-storage";
import * as client from "../../lib/black-market-client";
import * as builtins from "../../lib/black-market-builtins";
import * as chat from "../../lib/chat-storage";
import * as charWallet from "../../lib/char-wallet";
import * as characters from "../../lib/character-storage";
import * as characterView from "../../lib/character-view";
import * as gone from "../../lib/gone";
import * as kv from "../../lib/kv-db";
import * as money from "../../lib/chat-money";
import * as numbers from "../../lib/number-draft";
import * as pay from "../../lib/shopping-payment-request";
import * as price from "../../lib/shopping-price-display";
import * as shop from "../../lib/shopping-storage";
import * as shopEngine from "../../lib/shopping-engine";
import * as wallet from "../../lib/wallet-storage";
import { cleanupDeletedCharacter } from "../../lib/character-delete";
import { localFn } from "./helpers/local-fn";
import { mountFile } from "./helpers/mount-file";
import type { ShoppingOrder } from "../../lib/shopping-types";

type El = { type: unknown; props: Record<string, any> };
const walk = (x: any): El[] => Array.isArray(x) ? x.flatMap(walk) : x?.props ? [x, ...walk(x.props.children), ...walk(x.props.rightAction), ...walk(x.props.footer)] : [];
const text = (x: any): string => Array.isArray(x) ? x.map(text).join("") : x?.props ? text(x.props.children) : typeof x === "string" || typeof x === "number" ? String(x) : "";
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
const held = <T,>() => { let finish!: (value: T) => void, fail!: (error: Error) => void; const wait = new Promise<T>((yes, no) => { finish = yes; fail = no; }); return { finish, fail, wait }; };
const ev = { stopPropagation() {}, preventDefault() {}, currentTarget: { closest: () => null } };
function screen(app: ReturnType<typeof mountFile>, props: object = {}) {
  const all = () => { app.render({ onClose() {}, ...props }); return walk(app.render({ onClose() {}, ...props })[0]); };
  const button = (label: string) => all().find(n => n.type === "button" && (text(n).trim() === label || n.props["aria-label"] === label))?.props;
  const press = (label: string) => { const b = button(label); assert.ok(b && !b.disabled, `沒有可按的「${label}」`); b.onClick(ev); };
  all();
  return { all, button, press, shows: (words: string) => all().some(n => text(n).includes(words)) };
}

let id = "", sid = "";
beforeEach(() => {
  ({ id, sid } = newChar({ name: "周遠" }));
  for (const key of kv.kvKeysWithPrefix("ai_phone_black_market_")) kv.kvRemove(key);
  shop.saveShoppingState(shop.createDefaultShoppingState()); wallet.saveWalletState({ ...wallet.createDefaultWalletState(), balance: 1000 });
  charWallet.setCharWalletEnabled(id, true); charWallet.setCharWalletBalance(id, 100);
});

// ── 購物 ──
const item = (name = "杯子", priceLabel = "NT$10", quantityLabel = "x 1") => ({ id: `i_${name}`, title: name, priceLabel, quantityLabel, merchantLabel: "商家", subtitle: "藍", detail: "商品", previewIcon: "杯", tone: "mist" as const, tagLabel: "商品" });
const order = (n: number | string, over: object = {}) => ({ id: `o${n}`, items: [item()], totalLabel: "NT$10", summary: "杯子", merchantLabel: "商家", note: "x", statusLabel: "待代付", timeLabel: "12/31", paymentStatus: "payment_requested", paymentRequestId: `r${n}`, ...over }) as ShoppingOrder;
function store(cartItems = [item()], ai: object = {}, over: object = {}) {
  shop.saveShoppingState({ ...shop.createDefaultShoppingState(), cartItems, ...over });
  const win = new Proxy(window, { get: (o: any, k) => k === "setInterval" ? () => 0 : k === "clearInterval" ? () => {} : typeof o[k] === "function" ? o[k].bind(o) : o[k] });
  const ui = screen(mountFile("components/shopping/shopping-app.tsx", "ShoppingApp", {
    "@/lib/shopping-storage": shop, "@/lib/shopping-payment-request": pay, "@/lib/shopping-engine": { ...shopEngine, ...ai }, "@/lib/wallet-storage": wallet, "@/lib/chat-storage": chat,
    "@/lib/character-storage": characters, "@/lib/character-view": characterView, "@/lib/gone": gone, "@/lib/shopping-price-display": price,
    "@/components/checkphone/checkphone-bilingual-text": { normalizeCheckPhoneText: (t: string) => t }, "@/components/shopping/shopping-art": { mergeShoppingProducts: (...lists: unknown[][]) => lists.flat(), buildShoppingArtIndex: () => ({}), findShoppingArt: () => ({}) },
  }, { window: win, setTimeout: () => 0, clearTimeout() {} }));
  const cart = () => ui.all().find(n => n.props.className === "shop-nav")!.props.children[2].props.onClick();
  return { ...ui, buy() { cart(); ui.press("結帳"); ui.press("確認付款"); }, ask() { cart(); ui.press("請TA代付"); ui.press("傳送請求"); }, open: () => { cart(); ui.press("請TA代付"); },
    clear() { ui.press("更多"); ui.press("清空購物痕跡"); ui.all().find(n => n.props.confirmLabel === "確認清空")!.props.onConfirm(); },
    search(q: string) { ui.all().find(n => n.props["aria-label"] === "搜尋商品")!.props.onChange({ target: { value: q } }); return ui.all().find(n => n.props.className === "shop-search")!.props.onSubmit(ev) as Promise<void>; } };
}
const orders = () => shop.loadShoppingState().orders, mine = () => wallet.loadWalletState().balance, his = () => charWallet.loadCharWallet(id).balance, cards = () => chat.loadChatMessages(sid).filter(m => m.mediaType === "payment_request");
const answers = {
  room: (yes: boolean, seen = chat.loadChatMessages(sid)) => localFn("components/chat/chat-room.tsx", "handleAIMediaAction", { session: { id: sid, contactId: id }, ...chat, ...money, ...pay, ...charWallet, setMessages() {}, messages: [], buildAssistantActionEditMeta: () => ({}) })(yes ? "accept_payment_request" : "decline_payment_request", "周遠", "我", seen),
  background: (yes: boolean, seen = chat.loadChatMessages(sid)) => localFn("lib/follow-up-service.ts", "handleFollowUpMediaAction", { ...chat, ...money, ...pay, ...charWallet, resolveFollowUpSenderName: () => "周遠" })(yes ? "accept_payment_request" : "decline_payment_request", sid, seen),
};

test("請他代付：平常答應扣一次、標已付；訂單清掉了就不扣他的錢，也不標已付（聊天室和背景都一樣）", () => {
  for (const answer of [answers.room, answers.background]) {
    charWallet.setCharWalletBalance(id, 100);
    const ui = store(); ui.ask(); const seen = chat.loadChatMessages(sid);
    answer(true); assert.equal(his(), 90); assert.equal(orders()[0].paymentStatus, "paid_by_character"); assert.equal(cards().at(-1)!.mediaData?.status, "paid");
    answer(true, seen); assert.equal(his(), 90, "晚到的同一句不再扣");
    const again = store(); again.ask(); again.clear(); assert.equal(orders().length, 0);
    answer(true); assert.equal(his(), 90); assert.equal(cards().at(-1)!.mediaData?.status, "pending");
  }
});

test("訂單超過 80 筆：最早還沒付的還在，他答應時照樣付得到", () => {
  const ui = store(); ui.ask(); const waiting = orders()[0];
  shop.saveShoppingState({ ...shop.loadShoppingState(), cartItems: [item()], orders: [...Array.from({ length: 80 }, (_, i) => order(i)), waiting] });
  assert.equal(orders().length, 81); answers.room(true);
  assert.equal(orders().find(o => o.id === waiting.id)!.paymentStatus, "paid_by_character"); assert.equal(his(), 90);
});

test("沒寫價格、負的價格：結帳和代付都擋下並說是哪一件；免費和一般的照買", () => {
  for (const bad of [item("神祕箱", "價格洽詢"), item("折抵", "NT$-8"), item("折抵", "-NT$8")]) {
    const ui = store([item(), bad]); ui.buy(); assert.equal(mine(), 1000, bad.priceLabel); assert.equal(orders().length, 0); assert.ok(ui.shows(`「${bad.title}」`));
    const ask = store([bad]); ask.ask(); assert.equal(cards().length, 0); assert.ok(ask.shows(`「${bad.title}」`));
  }
  store([item(), item("貼紙", "免費"), item("提袋", "0 元")]).buy(); assert.equal(mine(), 990); assert.equal(orders()[0].items.length, 3);
});

test("等的時候清空：晚到的搜尋和推薦都不寫回來；沒清空的照常寫", async () => {
  const late = held<object>(), ui = store([], { generateShoppingSearchResults: () => late.wait }); const p = ui.search("項鍊"); ui.clear();
  late.finish({ result: { query: "項鍊", items: [item()], generatedAt: "x" } }); await p; assert.equal(shop.loadShoppingState().searchResult, undefined); assert.equal(ui.button("更多")!.disabled ?? false, false);
  const cat = held<object>(), home = store([], { generateShoppingCatalog: () => cat.wait }); const refresh = () => { home.press("重新整理首頁推薦"); home.all().find(n => n.props.confirmLabel === "重新整理")?.props.onConfirm(); };
  refresh(); home.clear(); cat.finish({ catalog: { categories: [], recommendations: [item()] } }); await settle(); assert.equal(shop.loadShoppingState().catalog.recommendations.length, 0);
  const ok = store([], { generateShoppingSearchResults: async () => ({ result: { query: "茶", items: [item("茶")], generatedAt: "x" } }) }); await ok.search("茶"); assert.equal(shop.loadShoppingState().searchResult?.items.length, 1);
});

test("代付選單開著時角色被刪了：不送、不重開他的私聊", async () => {
  const ui = store(); ui.open(); await cleanupDeletedCharacter(characters.loadCharacters()[0], false, { cleanup: async () => chat.saveChatSessions([]) } as never); characters.saveCharacters([]);
  ui.press("傳送請求"); assert.equal(orders().length, 0); assert.ok(!chat.loadChatSessions().some(s => s.contactId === id)); assert.ok(ui.shows("已經刪掉了"));
});

// ── 黑市 ──
const DRAFTS = "ai_phone_black_market_studio_drafts_v1";
const play = (key = "play", over: object = {}) => ({ ...builtins.BLACK_MARKET_BUILTIN_THEATERS[0], source: "community" as const, id: key, title: `作品${key}`, authorId: "seller", price: 120, ...over });
const credits = { userId: "me", displayName: "帳號名", balance: 1000, transactions: [], updatedAt: "2026-01-01T00:00:00Z" };
const scene = (who = id, theater = bm.copyBlackMarketTheaterToVault(play()).ownedTheater!) => bm.startBlackMarketSceneSession({ localTheaterId: theater.localId, characterId: who, characterName: "周遠", userName: "小滿" }).session!;
const say = (scene: string, content: string, role: "user" | "assistant" = "user") => bm.appendBlackMarketSceneMessage(scene, role, content)!;
const lines = (scene: string) => bm.getBlackMarketSceneSession(scene)?.messages.map(m => m.content);
const records = () => bm.loadAllBlackMarketTheaterProjectionEntries().length;
/** 真的場次引擎，只換掉提示詞組裝和模型 */
function theater(ai: { reply?: () => unknown; summary?: () => unknown; recall?: Promise<unknown> } = {}) {
  const count = { reply: 0, summary: 0 };
  const out = mountFile("lib/black-market-scene-engine.ts", "generateBlackMarketSceneReply", {
    "./black-market-storage": bm, "./black-market-builtins": builtins, "./gone": gone, "./character-storage": characters, "./next-paint": { nextPaint: async () => {} },
    "./macro-engine": { MacroEngine: class { expand(t: string) { return t; } }, postProcessTrim: (t: string) => t }, "./model-wrap": { unwrapModelFence: (t: string) => t },
    "./settings-storage": { loadBindingConfig: () => ({}), resolveAppBinding: () => ({ apiConfigId: "a" }), loadApiConfigs: () => [{ id: "a" }], loadPresets: () => [], loadRegexes: () => [], loadWorldBooks: () => [], resolveUserIdentity: () => ({ name: "小滿" }) },
    "./memory-service": { retrieveMemoriesForPrompt: async () => ai.recall ?? null, retrieveCoreMemoriesForPrompt: async () => null }, "./memory-storage": { loadMemoryConfig: () => ({}), incrementEventCounter() {} }, "./memory-summarizer": { maybeRunSummarization: async () => {} },
    "./short-term-assembler": { prepareShortTermContext: (_a: unknown, _b: unknown, o: { history: unknown[] }) => ({ truncatedHistory: o.history }) }, "./llm-prompt-assembler": { assemblePromptPayload: (o: { history: unknown[] }) => [...o.history] },
    "./chat-engine": { ChatEngineError: Error, sendLLMRequest: async () => { count.reply++; return ai.reply ? ai.reply() : "新的回覆"; } }, "./api-helpers": { simpleLLMCall: async () => { count.summary++; return ai.summary ? ai.summary() : { content: "記得" }; } },
  }).out as typeof engine;
  return { out, count };
}

test("小劇場重試：失敗時原本的回覆和後面的劇情都在；成功才換掉", async () => {
  const s = scene(); for (const [t, r] of [["甲", "user"], ["一", "assistant"], ["乙", "user"], ["二", "assistant"]] as const) say(s.id, t, r);
  const target = bm.getBlackMarketSceneSession(s.id)!.messages[1].id;
  await assert.rejects(theater({ reply: () => { throw new Error("斷線"); } }).out.generateBlackMarketSceneReply(s.id, "甲", { replaceFrom: target }), /斷線/); assert.deepEqual(lines(s.id), ["甲", "一", "乙", "二"]);
  await theater().out.generateBlackMarketSceneReply(s.id, "甲", { replaceFrom: target }); assert.deepEqual(lines(s.id), ["甲", "新的回覆"]);
  await theater().out.generateBlackMarketSceneReply(s.id, "接著說"); assert.deepEqual(lines(s.id), ["甲", "新的回覆", "接著說", "新的回覆"]);
});

test("等的時候丟棄、改劇情、刪角色：回覆不送或不寫，總結也不寫進記憶；平常只寫一次", async () => {
  const s = scene(); say(s.id, "甲");
  const recall = held<null>(), early = theater({ recall: recall.wait }), p1 = early.out.generateBlackMarketSceneReply(s.id, "甲"); await settle(); bm.discardBlackMarketSceneSession(s.id); recall.finish(null);
  await assert.rejects(p1, /丟棄/); assert.equal(early.count.reply, 0);
  const b = scene(); say(b.id, "選甲"); const r = held<string>(), p2 = theater({ reply: () => r.wait }).out.generateBlackMarketSceneReply(b.id, "選甲"); await settle();
  bm.updateBlackMarketSceneMessageAndTrimAfter(b.id, bm.getBlackMarketSceneSession(b.id)!.messages[0].id, "選乙"); r.finish("答甲"); await assert.rejects(p2, /變動/); assert.deepEqual(lines(b.id), ["選乙"]);
  const late = async (change: () => unknown) => { const sum = held<object>(), p = theater({ summary: () => sum.wait }).out.summarizeAndRecordBlackMarketScene(b.id); await change(); sum.finish({ content: "舊事" }); await assert.rejects(p); assert.equal(records(), 0); };
  await late(() => say(b.id, "又說了一句")); assert.equal(bm.getBlackMarketSceneSession(b.id)!.status, "active");
  const ok = theater(); await Promise.all([ok.out.summarizeAndRecordBlackMarketScene(b.id), ok.out.summarizeAndRecordBlackMarketScene(b.id)]); assert.equal(records(), 1);
  const c = scene(); say(c.id, "甲"); const sum = held<object>(), p3 = theater({ summary: () => sum.wait }).out.summarizeAndRecordBlackMarketScene(c.id); bm.discardBlackMarketSceneSession(c.id); sum.finish({ content: "x" }); await assert.rejects(p3, /丟棄/);
  const d = scene(); say(d.id, "甲"); const last = held<object>(), p4 = theater({ summary: () => last.wait }).out.summarizeAndRecordBlackMarketScene(d.id);
  await cleanupDeletedCharacter(characters.loadCharacters()[0], false, { cleanup: async () => {} } as never); characters.saveCharacters([]); last.finish({ content: "x" }); await assert.rejects(p4, /刪掉/); assert.equal(records(), 1);
});

test("場次超過 80：沒演完的都留著，只收掉最舊的已結束", () => {
  const waiting = scene(); for (let i = 0; i < 82; i++) { const s = scene(); bm.endBlackMarketSceneSession(s.id, "完"); }
  const all = bm.loadBlackMarketSceneSessions(); assert.ok(all.some(s => s.id === waiting.id)); assert.equal(all.length, 81);
});

async function market(cloud: object = {}, over: { ai?: Parameters<typeof theater>[0]; auto?: string } = {}) {
  const sent = { publish: [] as any[], update: [] as any[] };
  const ui = screen(mountFile("components/shopping/black-market-app.tsx", "BlackMarketApp", {
    "@/lib/account-context": { useAccount: () => ({ account: { id: "me", displayName: "帳號名" } }) }, "@/lib/kv-db": kv, "@/lib/black-market-storage": bm, "@/lib/black-market-builtins": builtins, "@/lib/number-draft": numbers, "@/lib/black-market-scene-engine": theater(over.ai).out,
    "@/lib/connection-error-text": { connectionErrorText: () => null }, "@/lib/character-storage": characters, "@/lib/character-view": characterView, "@/components/ui/use-character-view": { useVisibleCharacters: characterView.visibleCharacters },
    "@/lib/recent-character": { pickDefaultCharacterId: (l: { id: string }[]) => l[0]?.id ?? "" }, "@/lib/settings-storage": { resolveUserIdentity: () => ({ name: "小滿" }) },
    "@/lib/black-market-client": { ...client, fetchBlackMarketTheaters: async () => [], fetchBlackMarketWallet: async () => credits, fetchPurchasedBlackMarketTheatersCloud: async () => [], fetchBlackMarketTheater: async (key: string) => play(key), publishBlackMarketTheater: async (t: unknown) => { sent.publish.push(t); return t; }, updateBlackMarketTheater: async (t: unknown) => { sent.update.push(t); return t; }, ...cloud },
  }), over.auto ? { autoOpenLocalId: over.auto } : {});
  await settle();
  const field = (label: string) => ui.all().find(n => n.type === "label" && text(n).trim() === label)!.props.children.flat().find((n: El) => n?.type === "input").props;
  const pressAll = (...labels: string[]) => labels.forEach(ui.press);
  return { ...ui, sent, field, pressAll, box: () => ui.all().find(n => n.type === "textarea" && n.props.rows === 3)!.props, notice: () => text(ui.all().find(n => n.props.role === "status")) };
}
const drafts = () => JSON.parse(kv.kvGet(DRAFTS) || "[]");
const saved = (key: string, over: object = {}) => ({ id: key, title: key, draft: { title: key, price: "120", authorName: "匿名賣家" }, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", ...over });

test("暫存去演別的角色：晚到的回覆只寫進原本那場，不切畫面、不把正在打的字送錯人", async () => {
  const other = { ...characters.loadCharacters()[0], id: "other", name: "林澄" }; characters.saveCharacters([...characters.loadCharacters(), other]);
  const owned = bm.copyBlackMarketTheaterToVault(play()).ownedTheater!, a = scene(id, owned); say(a.id, "給周遠的"); const b = scene("other", owned);
  const late = held<string>(), ui = await market({}, { auto: owned.localId, ai: { reply: () => late.wait } });
  const pick = (who: string) => ui.all().find(n => n.type === "button" && text(n).includes(who))?.props.onClick(ev);
  pick("周遠"); ui.press("繼續小劇場"); ui.press("重新生成"); await settle(); ui.pressAll("稍後繼續", "確認暫存", "暗櫃", "啟封"); pick("林澄"); ui.press("繼續小劇場");
  ui.box().onChange({ target: { value: "給林澄的" } }); late.finish("遲到"); await settle();
  assert.deepEqual(lines(a.id), ["給周遠的", "遲到"]); assert.equal(ui.box().value, "給林澄的"); ui.press("傳送"); await settle();
  assert.deepEqual(lines(a.id), ["給周遠的", "遲到"]); assert.equal(lines(b.id)![0], "給林澄的");
});

test("小劇場沒寫成：最後那句下面有原因和重新生成，按了只再要一次，她那句不多一則", async () => {
  const owned = bm.copyBlackMarketTheaterToVault(play()).ownedTheater!, s = scene(id, owned); say(s.id, "你好");
  let asked = 0, down = true;
  const ui = await market({}, { auto: owned.localId, ai: { reply: () => { asked++; if (down) throw new Error("斷線"); return "在"; } } });
  ui.all().find(n => n.type === "button" && text(n).includes("周遠"))?.props.onClick(ev); ui.press("繼續小劇場");
  const row = () => ui.all().find(n => n.props.className === "cp-black-market-scene-empty" && n.props.role === "status"), again = () => row()!.props.children.at(-1).props.onClick;
  assert.match(text(row()), /這句還沒有回應/); again()(); assert.equal(row(), undefined, "生成中收起來"); await settle();
  assert.match(text(row()), /沒寫成/); down = false; const press = again(); press(); ui.all(); await settle();
  assert.equal(asked, 2); assert.deepEqual(lines(s.id), ["你好", "在"]); assert.equal(row(), undefined);
});

test("匿名和定價：點一下欄位不會變成帳號名、免費；自己改的照改", async () => {
  const ui = await market(); ui.pressAll("發布", "建立發布", "匿名賣家"); ui.field("發布暱稱").onFocus?.(); ui.field("價格").onFocus?.(); ui.press("發布共享"); await settle();
  assert.equal(ui.sent.publish[0].authorName, "匿名賣家"); assert.equal(ui.sent.publish[0].price, 120);
  const mine = await market(); mine.pressAll("發布", "建立發布"); mine.field("發布暱稱").onChange({ target: { value: "夜班" } }); mine.field("價格").onChange({ target: { value: "80" } }); mine.press("發布共享"); await settle();
  assert.deepEqual([mine.sent.publish[0].authorName, mine.sent.publish[0].price], ["夜班", 80]);
});

test("草稿：第 81 份不擠掉最舊的，兩個畫面各存各的都在，集市來的試演後仍帶著出處", async () => {
  kv.kvSet(DRAFTS, JSON.stringify(Array.from({ length: 80 }, (_, i) => saved(`d${i}`)))); const ui = await market(); ui.pressAll("發布", "建立發布", "存草稿"); assert.equal(drafts().length, 81);
  kv.kvRemove(DRAFTS); const a = await market(), b = await market(); for (const one of [a, b]) one.pressAll("發布", "建立發布", "存草稿"); assert.equal(drafts().length, 2);
  kv.kvRemove(DRAFTS); const c = await market(); c.pressAll("發布", "建立發布");
  c.all().find(n => n.props.type === "file")!.props.onChange({ target: { files: [{ text: async () => JSON.stringify({ type: "ai-phone-theater-draft", draft: { title: "別人的" }, importedFrom: "market/x" }) }] } }); await settle(); c.press("本機測試");
  assert.equal(drafts()[0].importedFrom, "market/x");
});

test("更新已發布的：連不上時不會另外多發一份；真的不在了才當新的發", async () => {
  const run = async (error: Error) => { kv.kvSet(DRAFTS, JSON.stringify([saved("d", { sourceTemplateId: "gone" })])); const ui = await market({ fetchBlackMarketTheater: async () => { throw error; } }); ui.press("發布"); ui.all().find(n => n.type === "button" && /草稿箱/.test(text(n)))!.props.onClick(ev); ui.press("編輯"); ui.press("更新發布"); await settle(); return ui.sent; };
  assert.deepEqual(await run(new Error("逾時")), { publish: [], update: [] });
  assert.equal((await run(new client.BlackMarketRequestError("沒有找到夜間檔案。", 404))).publish.length, 1);
});

test("載入很慢的「修改」：等的時候已經在打新稿就不蓋掉；沒動就照常打開", async () => {
  for (const typing of [true, false]) {
    const slow = held<ReturnType<typeof play>>(), ui = await market({ fetchBlackMarketTheaters: async () => [{ ...play("mine", { authorId: "me" }), openingHtml: "", aiInstruction: "" }], fetchBlackMarketTheater: () => slow.wait });
    ui.press("發布"); ui.press("修改"); if (typing) { ui.press("建立發布"); ui.field("檔案名字").onChange({ target: { value: "新稿" } }); }
    slow.finish(play("mine", { authorId: "me" })); await settle(); if (!typing) ui.all();
    assert.equal(ui.field("檔案名字").value, typing ? "新稿" : "作品mine");
  }
});

test("購買：餘額沒讀到也算買到；說買過了就把這一份補回來，不拿別份充數", async () => {
  const catalog = { fetchBlackMarketTheaters: async () => [play()] }, has = () => bm.loadBlackMarketState().ownedTheaters.map(t => t.remoteTemplateId);
  const buy = async (cloud: object) => { const ui = await market({ ...catalog, ...cloud }); ui.all().find(n => n.type === "button" && text(n).startsWith("購買"))!.props.onClick(ev); await settle(); return ui; };
  const ui = await buy({ purchaseBlackMarketTheaterCloud: async () => ({ theater: play() }) }); assert.deepEqual(has(), ["play"]); assert.match(ui.notice(), /已複製進暗櫃，餘額這次沒更新到/); assert.equal(bm.loadBlackMarketState().wallet.balance, 1000);
  bm.saveBlackMarketState({ ...bm.createDefaultBlackMarketState(), wallet: credits }); let n = 0;
  await buy({ purchaseBlackMarketTheaterCloud: async () => { throw new Error("已經收入暗櫃。"); }, fetchPurchasedBlackMarketTheatersCloud: async () => n++ === 0 ? [] : [play("another")] }); assert.deepEqual(has().sort(), ["another", "play"]);
});

test("雲端回覆：刪除收到看不懂的不算成功；買到但沒有餘額照樣算買到", async () => {
  const before = globalThis.fetch, reply = (body: string, status = 200) => { globalThis.fetch = (async () => new Response(body, { status })) as typeof fetch; };
  try {
    reply("<html>"); await assert.rejects(client.deleteBlackMarketTheater({ id: "a", authorId: "me" }), /沒有收到/); await assert.rejects(client.purchaseBlackMarketTheaterCloud("a"));
    reply('{"ok":true,"id":"a"}'); assert.equal(await client.deleteBlackMarketTheater({ id: "a", authorId: "me" }), "a");
    reply('{"ok":true,"purchased":true,"wallet":null,"theater":{}}'); assert.equal((await client.purchaseBlackMarketTheaterCloud("a")).wallet ?? null, null);
    reply('{"ok":false,"error":"沒有"}', 404); await assert.rejects(client.fetchBlackMarketTheater("a"), (error: unknown) => error instanceof client.BlackMarketRequestError && error.status === 404);
  } finally { globalThis.fetch = before; }
});

test("負號寫法不同、只有件數、逗號位置不對：結帳和代付都擋下，不扣錢；看得懂的照原價", () => {
  for (const [label, why] of [["NT$−8", /負的/], ["NT$−８", /負的/], ["2 入，價格未定", /沒有寫價格/], ["一盒 12 入", /沒有寫價格/], ["500ml", /沒有寫價格/], ["NT$1,20", /看不懂/], ["12,34 元", /看不懂/]] as const) {
    const ui = store([item(), item("神祕箱", label)]); ui.buy(); assert.equal(mine(), 1000, label); assert.equal(orders().length, 0); assert.ok(ui.all().some(n => why.test(text(n))), label);
    const ask = store([item("神祕箱", label)]); ask.ask(); assert.equal(cards().length, 0, label);
  }
  for (const [label, amount] of [["NT$1,290", 1290], ["NT$12,345.5", 12345.5], ["1,234,567", 1234567], ["NT$290 2 入", 290], ["2 入 NT$290", 290], ["3 組 299 元", 299], ["120", 120], ["＄２９０", 290], ["12.5元", 12.5], ["免費", 0], ["免費 2 入", 0], ["¥28.8", 28.8]] as const) {
    assert.equal(price.shoppingAmountOf(label), amount, label); assert.equal(price.unpayableItemNote([{ title: "杯子", priceLabel: label }]), "", label);
  }
});
