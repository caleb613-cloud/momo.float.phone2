// 記帳查錯 LD01～LD34：帳不會被蓋掉、多刪或復活；合計準到分；回顧不重複、不蓋掉新的。
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { kvGet, kvSet } from "../../lib/kv-db";
import * as ledger from "../../lib/ledger";
import type { LedgerEntry } from "../../lib/ledger";
import * as numbers from "../../lib/number-draft";
import * as characters from "../../lib/character-storage";
import { UNREADABLE_SAVES_KEY } from "../../lib/keep-unreadable";
import { loadChatMessages, loadChatSessions } from "../../lib/chat-storage";
import { collectPeekSummaries } from "../../lib/peek-phone";
import { clearOnlineChatMessages } from "../../lib/chat-storage";
import { mountFile } from "./helpers/mount-file";

const month = "2024-02";
const row = (amount = 1, id = "1", date = "2024-02-29", over: Partial<LedgerEntry> = {}): LedgerEntry => ({ id, type: "expense", amount, category: "餐飲", note: "", date, ...over });
const put = (entries: unknown, budget: unknown = 0) => kvSet(ledger.LEDGER_KEY, JSON.stringify({ entries, budget }));
const sum = (key = month) => ledger.summarizeMonth(ledger.loadLedger().entries, key);
const ask = (id: string, refresh = false) => ledger.getLedgerRecap(month, id, sum(), ledger.loadLedger().budget, refresh);
const noted = (sid: string) => loadChatMessages(sid).filter(item => item.content.includes("一起回顧了")).length;
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
/** 開一頁記帳；today 可以中途換 */
const env = { today: "2024-02-29" };
function open() {
  const app = mountFile("components/ledger/ledger-app.tsx", "LedgerApp", {
    "@/lib/number-draft": numbers, "@/lib/ledger": { ...ledger, monthKey: () => env.today.slice(0, 7) }, "@/lib/character-storage": characters,
    "@/lib/character-view": { visibleCharacters: (_: string, list: unknown) => list }, "@/lib/recent-character": { pickDefaultCharacterId: (list: { id: string }[]) => list[0]?.id ?? "" },
    "@/lib/future-letters": { localDateString: () => env.today },
  });
  const draw = () => app.render({ onClose() {} });
  const of = (label: string) => draw().find(n => [n.props["aria-label"], n.props.className, n.props.children].includes(label))?.props;
  const input = (label: string) => draw().find(n => n.props.onChange && [n.props["aria-label"], n.props.id].includes(label))!.props;
  draw();
  return {
    draw, of, input, press: (label: string) => of(label)!.onClick(), type: (label: string, value: string) => input(label).onChange({ target: { value } }),
    add(amount: string) { this.type("多少錢", amount); this.press("ledger-submit motion-press"); },
    remove() { this.press("餐飲，更多操作與刪除"); this.press("ledger-remove"); this.press("確定刪？"); },
    budget(text: string) { this.press("ledger-budget-open"); this.type("ledger-budget", text); this.press("存"); },
  };
}

test("兩頁都開著：先後記的都在、刪掉的不復活、另一頁的預算不被蓋掉", () => {
  put([]); const one = open(), two = open();
  one.add("8"); two.add("9"); assert.equal(sum().spent, 17);
  put([row()]); const a = open(), b = open();
  a.remove(); b.budget("90"); assert.deepEqual([sum().list.length, ledger.loadLedger().budget], [0, 90]);
  a.add("3"); assert.equal(ledger.loadLedger().budget, 90);
  b.add("4"); assert.equal(sum().spent, 7);
});

test("編號重複：跨月、同一個月都只刪按的那一筆；別頁已經刪掉的不動別筆", () => {
  put([row(), row(5, "1", "2024-03-01")]); open().remove();
  assert.deepEqual([sum().spent, sum("2024-03").spent], [0, 5]);
  put([row(3), row(8)]); const page = open();
  page.remove(); assert.equal(sum().spent, 3, "最上面那筆是 8");
  put([row(1, "a"), row(2, "b")]); const old = open(); put([row(1, "a")]); old.remove(); assert.equal(sum().spent, 1);
});

test("清單讀不懂：原文留著，以前留過的也不蓋掉", () => {
  for (const bad of [{ old: row(17) }, "舊帳", undefined]) {
    kvSet(UNREADABLE_SAVES_KEY, "{}"); put(bad, 5); const raw = kvGet(ledger.LEDGER_KEY)!;
    open().add("1");
    assert.equal(JSON.parse(kvGet(UNREADABLE_SAVES_KEY)!)[ledger.LEDGER_KEY], raw); assert.equal(sum().spent, 1);
    kvSet(ledger.LEDGER_KEY, "{壞"); ledger.loadLedger(); ledger.loadLedger();
    assert.deepEqual(Object.values(JSON.parse(kvGet(UNREADABLE_SAVES_KEY)!)), [raw, "{壞"]);
  }
  put([{ amount: "壞" }, row()]); open().add("2"); assert.match(kvGet(ledger.LEDGER_KEY)!, /壞/);
});

test("金額和預算照打的字進位到分；太大、不到一分、兩行都不收", () => {
  for (const [text, want] of [["1.005", 1.01], ["0.005", .01], ["+1,234.565", 1234.57], [".5", .5], ["5.", 5], ["9,999,999,999,999.99", 9999999999999.99]] as const) assert.equal(numbers.readMoney(text).amount, want, text);
  for (const text of ["90071992547409.91", "0.00499999999999999999", "10\n20", "-1", "0.004"]) assert.ok(numbers.readMoney(text).error, text);
  assert.deepEqual(["1.005", "0.001", "0.00", "2,000"].map(numbers.readBudget), [1.01, null, 0, 2000]);
  // 以前存的預算不改寫，算和看到的用同一個數字
  put([row(.01)], .001); const page = open();
  assert.deepEqual([page.of("ledger-budget-value")!.children, page.draw().find(n => "progress" in n.props)!.props.label], ["設一個數字", "花出去"]);
  assert.equal(ledger.loadLedger().budget, .001);
});

test("合計用整數的分加；日期、金額、收支寫壞的照列但不算，寫明有幾筆", () => {
  put([row(.01), row(.01, "2"), row(80000000000000, "3")]); assert.equal(sum().spent, 80000000000000.02);
  put([row(.1), row(.2, "2"), row(1.005, "3")]); assert.equal(sum().spent, 1.31);
  for (const odd of [row(10, "x", "2024-02-30"), row(10, "x", "2024-020-31"), row(-50, "x"), { ...row(200, "x"), type: undefined }]) {
    put([odd, row(70, "2")]); assert.deepEqual([sum().spent, sum().list.length, sum().odd], [70, 2, 1]);
    assert.ok(open().draw().some(n => [n.props.children].flat().join("") === "有 1 筆的日期或金額寫壞了，沒有算進合計"));
  }
  put([row(10, "1", "2023-02-28"), row(10, "2", "2024-02-29")]); assert.deepEqual([sum("2023-02").odd, sum().odd], [0, 0]);
  assert.deepEqual(["0001-01", "2024-12", "2025-01"].map((key, i) => ledger.shiftMonth(key, i === 2 ? -1 : 1)), ["0001-02", "2025-01", "2024-12"]);
  assert.equal(ledger.shiftMonth("0001-01", -1), "0001-01");
});

test("查手機看到的跟帳本一樣，不到一元不會變成 0", () => {
  put([row(.21)]); assert.match(collectPeekSummaries(["ledger"], new Date(2024, 1, 28)).ledger!, /支出 0\.21.*餐飲0\.21/);
});

test("表單：組字的 Enter 不送、重按同一種不換分類、沒選日期的跟著今天、比例和進度對得上", () => {
  put([], 99); const page = open(), composing = { key: "Enter", nativeEvent: { isComposing: true } }, enter = { key: "Enter", nativeEvent: { isComposing: false } };
  page.type("多少錢", "１２"); page.input("多少錢").onKeyDown(composing); assert.equal(sum().spent, 0);
  page.press("ledger-budget-open"); page.type("ledger-budget", "１"); page.input("ledger-budget").onKeyDown(composing); assert.equal(ledger.loadLedger().budget, 99);
  page.input("ledger-budget").onKeyDown(enter); assert.equal(ledger.loadLedger().budget, 1);
  page.draw().filter(n => n.props.className === "ledger-cat-btn")[1].props.onClick(); page.press("花出去");
  page.input("多少錢").onKeyDown(enter); assert.equal(sum().list[0].category, "交通");
  try {
    env.today = "2024-12-31"; const late = open(); env.today = "2025-01-01"; late.add("1");
    assert.equal(ledger.loadLedger().entries.at(-1)!.date, "2025-01-01");
    late.type("日期", "2024-12-30"); late.add("2"); assert.equal(ledger.loadLedger().entries.at(-1)!.date, "2024-12-30");
  } finally { env.today = "2024-02-29"; }
  put([row(.01)]); assert.equal(open().of("ledger-cat-fill")!.style.transform, "scaleX(1)");
});

test("回顧：同時問兩個人都存；同一份只問一次、記一次；晚到的舊回顧不蓋新的", async () => {
  const { id, sid } = newChar(), other = `${id}b`;
  characters.saveCharacters([...characters.loadCharacters(), { ...characters.loadCharacters()[0], id: other } as never]);
  put([row()], 1.005); kvSet(ledger.LEDGER_RECAPS_KEY, "{}"); setModel(() => "省著點");
  await Promise.all([ask(id), ask(id), ask(other)]);
  assert.equal(Object.keys(ledger.loadLedgerRecaps()).length, 2); assert.equal(calls.length, 2); assert.equal(noted(sid), 1);
  assert.equal(ledger.isRecapStale(month, id, sum(), 1.005), false, "剛寫完不說改過");
  // 舊存檔記的是沒進位的預算、別的分類順序
  put([row(), row(1, "2", month + "-01", { category: "交通" })]);
  kvSet(ledger.LEDGER_RECAPS_KEY, JSON.stringify({ [`${month}|${id}`]: { text: "舊", facts: `${month} 本月支出 2，收入 0，預算 1.005。各分類：交通 1、餐飲 1。` } }));
  assert.equal(ledger.isRecapStale(month, id, sum(), 1.005), false);
  let release!: (text: string) => void;
  setModel(() => new Promise<string>(resolve => { release = resolve; })); const slow = ask(id, true); await tick();
  put([row(10)]); setModel(() => "花了十元"); await ask(id, true);
  release("花了兩元"); assert.equal((await slow)!.text, "花了十元"); assert.equal(ledger.loadLedgerRecaps()[`${month}|${id}`].text, "花了十元");
  clearOnlineChatMessages(sid);
});

test("回顧：等的時候角色刪了就不存、不開聊天；存檔欄位壞了不出錯；截短不留半個表情", async () => {
  const { id } = newChar(); put([row()]); kvSet(ledger.LEDGER_RECAPS_KEY, "{}");
  setModel(() => `${"字".repeat(148)}🍎結尾`); assert.ok(((await ask(id))!.text as string & { isWellFormed(): boolean }).isWellFormed());
  kvSet(ledger.LEDGER_RECAPS_KEY, JSON.stringify({ [`${month}|${id}`]: { text: "好的", facts: 32 } }));
  assert.equal(ledger.isRecapStale(month, id, sum(), 0), false); assert.equal(ledger.isRecapUnchecked(month, id), true);
  let release!: (text: string) => void; setModel(() => new Promise<string>(resolve => { release = resolve; }));
  const before = kvGet(ledger.LEDGER_RECAPS_KEY), sessions = loadChatSessions().length, pending = ask(id, true); await tick();
  characters.saveCharacters([]); release("好"); 
  assert.equal(await pending, null); assert.equal(kvGet(ledger.LEDGER_RECAPS_KEY), before); assert.equal(loadChatSessions().length, sessions);
});

test("回顧畫面：更新失敗舊的還在、換人不用等、空帳不能再問、刪掉的人不在選單", async () => {
  const { id } = newChar(), other = `${id}b`, again = "照新的金額再說一次（用一次 API）";
  characters.saveCharacters([...characters.loadCharacters(), { ...characters.loadCharacters()[0], id: other } as never]);
  put([row()]); kvSet(ledger.LEDGER_RECAPS_KEY, "{}"); setModel(() => "省著點"); const page = open();
  page.press("請 TA 說說這個月"); await tick(); assert.equal(page.of("ledger-recap")!.children, "省著點");
  page.add("3"); setModel(() => ({ status: 500 })); page.press(again); await tick(); await tick();
  assert.equal(page.of("ledger-recap")!.children, "省著點"); assert.ok(page.of("這次沒說上話，晚點再試一次。"));
  let release!: (text: string) => void; setModel(() => new Promise<string>(resolve => { release = resolve; }));
  page.press(again); assert.equal(page.of("TA 在翻帳本…")!.disabled, true);
  page.type("月底回顧角色", other); assert.equal(page.of("請 TA 說說這個月")!.disabled, false); assert.equal(page.of("ledger-recap"), undefined);
  await tick(); release("花了四元"); await tick(); assert.equal(page.of("ledger-recap"), undefined, "不接到別人名下");
  page.type("月底回顧角色", id); assert.equal(page.of("ledger-recap")!.children, "花了四元");
  page.remove(); page.remove(); assert.equal(page.of(again)!.disabled, true);
  characters.saveCharacters(characters.loadCharacters().filter(item => item.id !== id));
  assert.deepEqual(page.draw().filter(n => n.type === "option").map(n => n.props.value), [other]); assert.equal(page.input("月底回顧角色").value, other);
});

test("圓環：還沒用完時唸出來的進度不到 100", () => {
  const ring = mountFile("components/ledger/ledger-ring.tsx", "LedgerRing", {}, { window: { matchMedia: () => ({ matches: true }) } });
  const now = (ratio: number) => ring.render({ ready: true, ratio, amount: ratio, label: "預算已用", value: "", size: "s", over: false, progress: true })[0].props["aria-valuenow"];
  assert.deepEqual([now(.999), now(.5), now(1), now(1.2)], [99, 50, 100, 100]);
});

test("LX01、LX02 另一頁改過預算：打開預算欄是現在的數字；整個月都是看不懂日期的帳就不請他說", () => {
  put([], 50); const one = open(), two = open(); two.budget("61"); one.add("3"); one.press("ledger-budget-open"); assert.equal(one.input("ledger-budget").value, "61");
  one.type("ledger-budget", "7"); one.type("多少錢", "1"); assert.equal(one.input("ledger-budget").value, "7", "打到一半的不動");
  const button = () => { const page = open(); return page.of("請 TA 說說這個月")!.disabled; };
  newChar(); put([row(50, "e", "2024-02-31")]); assert.equal(button(), true); put([row(50, "e", "2024-02-31"), row()]); assert.equal(button(), false);
});
