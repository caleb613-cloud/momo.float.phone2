// 查手機讀格式：寫錯一點的數字、留言數、放錯分類、只有標題行的回覆（假 API）
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { generateCheckPhoneAppBatch, normalizeShoppingPayload, parseShoppingBlockPayload } from "../../lib/checkphone-engine";
import type { CheckPhoneAppId } from "../../lib/checkphone-config";
import { splitCheckPhoneBatchOutput } from "../../lib/checkphone-batch-split";
import { adaptCheckPhoneFactoryText } from "../../lib/checkphone-factory-compat";
import { parseReplyTargetNumber } from "../../lib/checkphone-text-compat";

const T = "2026-01-02T10:00:00+08:00";
const PROFILE = "[暱稱]月亮\n[使用者名稱]moon\n";
const lines = (count: number, make: (index: number) => string) => Array.from({ length: count }, (_, index) => make(index + 1)).join("\n");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function read(appId: CheckPhoneAppId, raw: string, name = "小明"): Promise<any> {
    const { id } = newChar({ name });
    setModel(() => raw);
    return (await generateCheckPhoneAppBatch(id, [appId])).items[0]?.payload ?? null;
}

test("數字：全形小數、小數點開頭讀得對，隔著空白或換行的兩個數字不接成一個", async () => {
    const plays = async (value: string) => (await read("bilibili", `#觀看記錄\n##影片1\n[標題]晚安\n[播放量]${value}`)).watchHistory[0].playCount;
    for (const [value, want] of [["４．５萬", 45000], [".5萬", 5000], ["1 2", 0], ["12\n3 則", 12]] as const) assert.equal(await plays(value), want, value);
    // 平常的寫法照舊
    for (const [value, want] of [["4.5萬", 45000], ["4.5 萬次播放", 45000], ["1,234", 1234], ["１，２３４", 1234], ["1 234 567", 1234567], ["約 2.3 million", 2300000], ["28w", 280000], ["沒有", 0]] as const) assert.equal(await plays(value), want, value);
    const price = async (value: string) => (await read("takeout", `#美食\n##訂單1\n[店鋪]大樹\n[時間]${T}\n[金額]${value}\n[商品1]飯\n[商品1圖示]🍚`)).orders[0].amount;
    for (const [value, want] of [["１２．５０", 12.5], [".75", 0.75], ["－５０", 0], ["48", 48], ["NT$ 1,250", 1250], ["0", 0]] as const) assert.equal(await price(value), want, value);
});

test("留言數：不會少於看得到的留言；寫得比較多的照舊", async () => {
    const comments = "\n[留言1使用者名稱]小雨\n[留言1作者]小雨\n[留言1內容]一起\n[留言2使用者名稱]小風\n[留言2作者]小風\n[留言2內容]好";
    const cases: [CheckPhoneAppId, string, string, string][] = [
        ["instagram", `${PROFILE}#貼文\n##貼文1\n[正文]散步`, "留言量", "posts"],
        ["douyin", `${PROFILE}#作品\n##貼文1\n[貼文標題]散步`, "留言量", "works"],
        ["weibo", "#首頁微博1\n[作者]小景\n[正文]小雨", "留言數", "homePosts"],
        ["weibo", "#首頁Threads1\n[作者]小景\n[正文]小雨", "留言數", "homePosts"],
        ["xiaohongshu", "#首頁筆記1\n[作者]小景\n[標題]帶傘\n[正文]小雨\n[點讚]800\n[收藏]300", "留言數", "homeNotes"],
    ];
    for (const [appId, raw, label, list] of cases) {
        for (const [written, want] of [["0", 2], ["1", 2], ["35", 35]] as const) {
            const item = (await read(appId, `${raw}\n[${label}]${written}${comments}`))[list][0];
            assert.deepEqual([item.commentCount, item.comments.length], [want, 2], `${appId} ${written}`);
        }
    }
});

test("回覆對象：全形編號認得，指到沒內容的留言就不連", async () => {
    assert.deepEqual(["留言 ２", "2", "留言2"].map(parseReplyTargetNumber), [2, 2, 2]);
    const raw = (first: string) => `${PROFILE}#作品\n##貼文1\n[貼文標題]散步\n[留言1使用者名稱]小雨${first}\n[留言2使用者名稱]小風\n[留言2內容]一起\n[留言2回覆對象]留言1`;
    const reply = async (first: string) => (await read("douyin", raw(first))).works[0].comments.at(-1);
    assert.equal((await reply("")).replyToCommentId, undefined);
    const linked = await reply("\n[留言1內容]走嗎");
    assert.equal(linked.replyTo, "小雨");
    assert.ok(linked.replyToCommentId);
});

test("X：放錯分類的喜歡回到喜歡，不算自己發的；分類對的照舊", async () => {
    const payload = await read("x", `${PROFILE}#貼文\n##貼文1\n[正文]早安\n##喜歡1\n[作者]阿星\n[正文]我的生日\n#喜歡\n##喜歡1\n[作者]阿河\n[正文]下雨\n##貼文2\n[作者]阿山\n[正文]爬山`);
    assert.deepEqual(payload.posts.map((item: { body: string }) => item.body), ["早安"]);
    assert.deepEqual(payload.likes.map((item: { authorName: string }) => item.authorName).sort(), ["阿山", "阿星", "阿河"].sort());
});

test("Steam 總時數不少於近兩週；Reddit 留言積分可以是負的", async () => {
    const game = async (total: string, recent: string) => (await read("steam", `#最近在玩\n##遊戲1\n[遊戲名]貓\n[總時長]${total}\n[近兩週時長]${recent}`)).recentlyPlayed[0];
    assert.equal((await game("0", "1.5")).totalHours, 1.5);
    const normal = await game("42.8", "8.6");
    assert.deepEqual([normal.totalHours, normal.recentHours], [42.8, 8.6]);
    const karma = async (value: string) => (await read("reddit", `${PROFILE}[Comment Karma]${value}\n#Comments\n##留言1\n[正文]回覆`)).profile.commentKarma;
    assert.deepEqual([await karma("-5"), await karma("1.2k"), await karma("")], [-5, 1200, 0]);
});

test("只有標題行、沒有內容的回覆不算成功，原本的不會被空的蓋掉", async () => {
    const cases: [CheckPhoneAppId, string, string][] = [
        ["assets", "#帳戶1", "\n[名稱]日常"],
        ["shopping", "#推薦1", "\n[名稱]麵包"],
        ["shopping", "#訂單1", "\n[摘要]一把傘"],
        ["music", "#最近播放1\n[歌名]晚安", "\n[歌手]某某"],
        ["reading", "#書摘1\n[書名]範例\n[摘錄]一句", "\n#在讀1\n[書名]範例"],
        ["xiaohongshu", "#首頁筆記1", "\n[標題]帶傘"],
        ["weibo", "#首頁微博1", "\n[正文]小雨"],
    ];
    for (const [appId, shell, rest] of cases) {
        assert.equal(await read(appId, shell), null, `${appId} ${shell}`);
        assert.ok(await read(appId, shell + rest), `${appId} 有內容`);
    }
});

test("資產：全形尾號留前面的零；流水指著的帳戶不會被裁掉", async () => {
    const raw = (tail: string) => `${lines(7, (index) => `#帳戶${index}\n[名稱]卡${index}\n[尾號]${tail}`)}\n#流水1\n[標題]早餐\n[金額]- $50\n[帳戶]卡7`;
    for (const tail of ["００１２", "0012"]) assert.equal((await read("assets", raw(tail))).accounts[0].maskedNumber, "•••• 0012");
    const payload = await read("assets", raw("0012"));
    assert.equal(payload.accounts.find((item: { id: string }) => item.id === payload.activities[0].accountId)?.title, "卡7");
    assert.equal((await read("assets", raw("0012").replace("[帳戶]卡7", "[帳戶]卡2"))).accounts.length, 6);
});

test("購物：收完貨、待評價、待付款不算待收貨；購物車和收藏的數字等於留下來的筆數", () => {
    const parse = (raw: string) => normalizeShoppingPayload(parseShoppingBlockPayload(raw).parsed)!;
    const pending = (status: string) => parse(`#訂單1\n[狀態]${status}\n[商品1名稱]餐具`).stats.pendingCount;
    for (const status of ["已收貨", "已確認收貨", "已完成配送", "已收貨，待評價", "待評價", "待付款", "已取消", "已送達"]) assert.equal(pending(status), 0, status);
    for (const status of ["待收貨", "配送中", "運輸中", "待發貨", "已送達，待取件"]) assert.equal(pending(status), 1, status);
    const full = parse(`${lines(7, (index) => `#購物車${index}\n[名稱]甲${index}`)}\n${lines(11, (index) => `#收藏${index}\n[名稱]乙${index}`)}`);
    assert.deepEqual([full.stats.cartCount, full.stats.savedCount], [full.cartItems.length, full.savedItems.length]);
    assert.equal(parse("#購物車1\n[名稱]甲").stats.cartCount, 1);
});

test("音樂：歌單用到的歌不會被裁掉；同一首收藏了，最近播放也是喜歡的", async () => {
    const payload = await read("music", `${lines(17, (index) => `#最近播放${index}\n[歌名]歌${index}\n[歌手]某某`)}\n#收藏歌曲1\n[歌名]歌1\n[歌手]某某\n#收藏歌曲2\n[歌名]歌2\n[歌手]別人\n#歌單1\n[名稱]夜裡\n[歌曲1]歌17`);
    const ids = new Set(payload.recentTracks.map((item: { id: string }) => item.id));
    assert.ok(payload.playlists[0].trackIds.length === 1 && payload.playlists[0].trackIds.every((id: string) => ids.has(id)));
    assert.deepEqual(payload.recentTracks.slice(0, 2).map((item: { liked: boolean }) => item.liked), [true, false]);
});

test("閱讀：書名完全一樣的優先；多寫書名號照舊認得；有筆記的書不會被裁掉", async () => {
    const note = (index: number, title: string) => `#筆記${index}\n[書名]${title}\n[標題]想法${index}\n[正文]讀過`;
    const payload = await read("reading", `#在讀1\n[書名]範例\n#書架1\n[書名]範 例\n${note(1, "範 例")}\n${note(2, "《範例》")}`);
    assert.deepEqual(payload.notes.map((item: { bookId: string }) => item.bookId), [payload.libraryBooks[0].id, payload.currentBooks[0].id]);
    const many = await read("reading", `${lines(6, (index) => `#在讀${index}\n[書名]書${index}`)}\n${note(1, "書5")}`);
    assert.deepEqual(many.currentBooks.map((item: { title: string }) => item.title), ["書1", "書2", "書3", "書4", "書5"]);
});

test("豆瓣動態：影評、書評、日記、聽過、想看、想讀各留自己的類型", async () => {
    for (const [label, type] of [["影評", "movie_review"], ["書評", "book_review"], ["日記", "diary"], ["聽過", "listened"], ["想看", "want_watch"], ["想讀", "want_read"], ["發帖", "post"], ["看不懂的", "post"]]) {
        assert.equal((await read("douban", `#動態1\n[類型]${label}\n[標題]雨\n[時間]${T}`)).activities[0].type, type, label);
    }
});

test("小紅書：只補太低的那個數字；新帳號的零留著，漏寫的照舊補", async () => {
    const note = "#首頁筆記1\n[作者]小景\n[標題]帶傘\n[正文]小雨";
    const counts = async (like: string, save: string) => {
        const item = (await read("xiaohongshu", `${note}\n[點讚]${like}\n[收藏]${save}\n[留言數]5`)).homeNotes[0];
        return [item.likeCount, item.saveCount];
    };
    assert.deepEqual([await counts("18000", "1"), await counts("0", "0"), await counts("800", "300")], [[18000, 25], [25, 25], [800, 300]]);
    const profile = async (head: string) => {
        const { followerCount, followingCount, likedAndSavedCount } = (await read("xiaohongshu", `${head}${note}`)).profile;
        return [followerCount, followingCount, likedAndSavedCount];
    };
    assert.deepEqual(await profile("[粉絲]0\n[關注]0\n[讚藏]0\n"), [0, 0, 0]);
    assert.deepEqual(await profile("[粉絲]1.2萬\n[關注]120\n[讚藏]8,800\n"), [12000, 120, 8800]);
    assert.ok((await profile("")).every((count) => count >= 10));
    assert.ok((await profile("[粉絲]0\n[關注]120\n[讚藏]8800\n"))[0] >= 10);
});

test("小紅書：未讀對得上最後看到的那一則；沒寫暱稱時作者名字留著", async () => {
    const thread = (count: number, last: string) => `#訊息1\n[名稱]阿章\n${lines(count, (index) => `[訊息${index}作者]阿章\n[訊息${index}方向]${index === count ? last : "outgoing"}\n[訊息${index}正文]句${index}`)}`;
    for (const [count, last, unread] of [[11, "incoming", true], [11, "outgoing", false], [3, "incoming", true]] as const) {
        const row = (await read("xiaohongshu", thread(count, last))).messageThreads[0];
        assert.deepEqual([row.unread, row.messages.at(-1).text, row.messages.length], [unread, `句${count}`, Math.min(count, 10)]);
    }
    const note = "#首頁筆記1\n[作者]小明\n[標題]帶傘";
    assert.equal((await read("xiaohongshu", note)).homeNotes[0].authorName, "小明");
    assert.equal((await read("xiaohongshu", `[暱稱]月亮\n${note}`)).homeNotes[0].authorName, "月亮");
});

test("一次更新多個：同一個 App 先空段再有內容，留有內容的；都有內容照舊留完整的", () => {
    const text = (raw: string) => splitCheckPhoneBatchOutput(raw, ["notes"]).sections.get("notes")?.text;
    assert.equal(text("<<<APP:notes>>><<<END_APP>>>\n<<<APP:notes>>>有效<<<END_APP>>>"), "有效");
    assert.equal(text("<<<APP:notes>>>有效<<<END_APP>>>\n<<<APP:notes>>><<<END_APP>>>"), "有效");
    assert.equal(text("<<<APP:notes>>>半段\n<<<APP:notes>>>完整<<<END_APP>>>"), "完整");
});

test("舊出廠提示詞：資產段以外自己寫的行不動；CRLF 換行的也認得", () => {
    const own = "自訂範例\n[金額]- ¥32\n<checkphone_assets_instruction>\n自訂\n</checkphone_assets_instruction>";
    assert.equal(adaptCheckPhoneFactoryText(own, new Map()), own);
    const inside = "<checkphone_assets_instruction>\n[金額]- ¥32\n</checkphone_assets_instruction>";
    assert.doesNotMatch(adaptCheckPhoneFactoryText(inside, new Map()), /¥32/);
    const notes = "<checkphone_notes_instruction>\n[時間]<相對時間或具體時間>\n</checkphone_notes_instruction>";
    const fresh = adaptCheckPhoneFactoryText(notes, new Map());
    assert.notEqual(fresh, notes);
    assert.equal(adaptCheckPhoneFactoryText(notes.replace(/\n/g, "\r\n"), new Map()), fresh);
});

test("CZ08～10、13 第七本相簿的照片也找得到是哪一本；退款中的不算待收貨，還沒送完的算", async () => {
    const book = (index: number) => `#相簿${index}\n[名稱]冊${index}\n##照片1\n[標題]圖${index}\n[描述]描述${index}`;
    const payload = await read("photos", lines(7, book)); assert.equal(payload.photos.length, 7);
    assert.ok(payload.photos.every((photo: { albumId: string }) => payload.albums.some((album: { id: string }) => album.id === photo.albumId)));
    const empty = await read("photos", `${lines(7, (index) => `#相簿${index}\n[名稱]空${index}`)}\n${book(8)}`); assert.equal(empty.albums.length, 6, "空的照舊截到六本"); assert.ok(empty.albums.some((album: { title: string }) => album.title === "冊8"));
    const pending = (status: string) => normalizeShoppingPayload(parseShoppingBlockPayload(`#訂單1\n[狀態]${status}\n[商品1名稱]餐具`).parsed)!.stats.pendingCount;
    for (const status of ["待退款", "已取消，等待退款", "退款中"]) assert.equal(pending(status), 0, status);
    for (const status of ["未完成配送", "待出貨", "配送中"]) assert.equal(pending(status), 1, status);
});
