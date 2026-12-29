// 熱點日報查錯修正：同一則的合併不能吃掉數字差異、壞來源不洗掉舊內容、點開紀錄跟畫面一致（樣本寫死，不連外）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { cleanFeedSummary, readableNewsText, safeNewsLink } from "../../lib/hot-news-text";
import { fetchHotNewsDigest, loadCachedDigest, normalizeDigest, saveCachedDigest } from "../../lib/hot-news";
import { loadCrossAppItems, recordHotNewsRead } from "../../lib/cross-app-timeline";
import { GET } from "../../app/api/hot-news/route";

const setFetch = (fn: (url: string) => Promise<Response>) => { (globalThis as { fetch: unknown }).fetch = fn; };
const xml = (...items: string[]) => `<rss><channel>${items.join("")}</channel></rss>`;
const rss = (title: string, n: number, agoMs = 0, date = new Date(Date.now() - agoMs).toUTCString()) =>
  `<item><title>${title}</title><link>https://a.test/${n}</link><pubDate>${date}</pubDate></item>`;
type Item = { title: string; multiSource: boolean };
/** 依網址關鍵字給各來源內容，沒給的當連不上 */
const feeds = (map: Record<string, string>) => setFetch(async url => {
  const key = Object.keys(map).find(k => String(url).includes(k));
  return key ? new Response(map[key]) : new Response("x", { status: 500 });
});

test("摘要：否認、負號、小數點、地區、延期都留著；只多媒體名稱才拿掉", () => {
  for (const [title, raw] of [["市長辭職", "市長辭職？市府否認"], ["氣溫5度", "氣溫-5度"], ["雨量15毫米", "雨量1.5毫米"], ["明日停課", "明日停課僅限山區"], ["展覽開幕 - 主辦方", "展覽開幕延後一週"]])
    assert.equal(cleanFeedSummary(raw, title), raw);
  assert.equal(cleanFeedSummary("新線通車 中央社", "新線通車 - 中央社"), "");
  assert.equal(cleanFeedSummary("新線通車 經濟日報", "新線通車"), "");
});

test("顯示與網址：比較式、單位、組合表情留著；打不開的網址不算", () => {
  assert.equal(readableNewsText("比分 A<B，對照 C>D"), "比分 A<B，對照 C>D");
  assert.equal(readableNewsText("今天 &deg;C"), "今天 °C");
  assert.equal(readableNewsText("台北👨‍👩‍👧"), "台北👨‍👩‍👧");
  assert.equal(readableNewsText("今日 https://a.test/x！另外下雨"), "今日！另外下雨");
  for (const bad of ["https://#", "http://[]/", "https://a.test:abc/"]) assert.equal(safeNewsLink(bad), "");
  // 舊快取裡網址壞掉的那則還看得到
  assert.equal(normalizeDigest({ updatedAt: "", items: [{ title: "舊的一則", link: "https://#" }] })?.items.length, 1);
});

// 伺服器有半小時快取，全部失敗的情況要排在成功之前
test("伺服器：維修頁、缺連結、日期看不懂都算抓不到", async () => {
  for (const body of ["<html>維修</html>", xml("<item><title>只有標題</title></item>"), xml(rss("天氣", 1, 0, "時間未知"))]) {
    feeds({ politics: body });
    assert.equal((await GET()).status, 502);
  }
});

test("伺服器：數字不同的不合併；同媒體兩頻道不算多家；更正版與較新時間留下", async () => {
  feeds({
    politics: xml(rss("降雨1.5毫米", 1), rss("氣溫-5度", 2), rss("道路封閉", 3), rss("舊標題", 4, 60_000), rss("停水公告", 5, 80_000)),
    social: xml(rss("道路封閉", 6)),
    ltn: xml(rss("降雨15毫米", 7), rss("氣溫5度", 8), rss("更正標題", 4), rss("停水公告", 9)),
  });
  const { items } = await (await GET()).json() as { items: (Item & { pubDate: string; link: string })[] };
  const titles = items.map(item => item.title).sort();
  assert.deepEqual(titles, ["停水公告", "更正標題", "氣溫-5度", "氣溫5度", "道路封閉", "降雨1.5毫米", "降雨15毫米"].sort());
  assert.equal(items.find(item => item.title === "道路封閉")?.multiSource, false);
  const water = items.find(item => item.title === "停水公告");
  assert.equal(water?.multiSource, true);
  assert.equal(water?.link, "https://a.test/9");
});

test("手機端：沒時間的空清單、同一毫秒較早的回應，都不蓋掉現有內容", async () => {
  const at = "2026-12-25T00:00:00Z";
  const row = (title: string, updatedAt = at) => Response.json({ updatedAt, items: [{ title, link: "https://a.test/1" }] });
  saveCachedDigest({ updatedAt: "2026-12-24T00:00:00Z", items: normalizeDigest({ items: [{ title: "留著", link: "https://a.test/1" }] })!.items });
  setFetch(async () => Response.json({ items: [] }));
  await assert.rejects(fetchHotNewsDigest(), /不完整/);
  assert.equal(loadCachedDigest()?.items[0].title, "留著");
  let release!: (res: Response) => void;
  setFetch(() => new Promise<Response>(resolve => { release = resolve; }));
  const slow = fetchHotNewsDigest();
  const finishSlow = release;
  setFetch(async () => row("較新"));
  await fetchHotNewsDigest();
  finishSlow(row("較舊"));
  assert.equal((await slow).items[0].title, "較新");
});

test("點開紀錄：更正標題會換、時鐘調回不擋、壞資料跳過、不切半個表情", () => {
  const now = Date.parse("2028-03-01T00:00:00Z");
  const at = (diff: number) => new Date(now + diff).toISOString();
  const events = () => loadCrossAppItems("c", { userName: "小滿", enabled: { hotnews: true }, nowMs: now });
  assert.equal(events().length, 0);
  recordHotNewsRead({ link: "https://a.test/1", title: "明日停班" }, at(86_400_000));
  recordHotNewsRead({ link: "https://a.test/1", title: "明日停班" }, at(-10));
  recordHotNewsRead({ link: "https://a.test/1", title: "更正，明日上班 news.example.org/a" }, at(0));
  assert.deepEqual(events().map(e => e.summary), ["小滿看了新聞：「更正，明日上班」"]);
  recordHotNewsRead({ link: "https://a.test/2", title: `${"甲".repeat(69)}😀尾` }, at(0));
  assert.ok(events().every(e => !/[\ud800-\udfff]/u.test(e.summary) && e.summary.length <= 80));
});
