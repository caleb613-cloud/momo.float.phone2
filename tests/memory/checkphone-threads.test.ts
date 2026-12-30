// 查手機的 Threads：新舊標籤讀到同一格、舊存檔照開、動態只從存著的內容整理（假 API）
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as bilingual from "../../lib/bilingual-text";
import { generateCheckPhoneAppBatch } from "../../lib/checkphone-engine";
import * as compat from "../../lib/checkphone-text-compat";
import { currentPresetText } from "../../lib/preset-current";
import { tick } from "./helpers/mini-mount";
import { mountFile } from "./helpers/mount-file";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Rec = Record<string, any>;
const raw = (old: boolean) => `[暱稱]港口的風\n[帳號]@harbor\n[簡介]等船\n[${old ? "關注" : "追蹤"}]12\n[粉絲]3400\n[獲讚]9
#首頁${old ? "微博" : "Threads"}1\n[作者]巷口咖啡\n[身份]店家\n[正文]第一杯比較甜\n[圖示]☕\n[轉發]5\n[留言數]30\n[點讚]12000\n[留言1作者]阿澈\n[留言1內容]留一杯給我\n[留言2作者]海風\n[留言2回覆對象]留言1\n[留言2內容]我也要
#${old ? "熱搜" : "熱門話題"}1\n[標題]連假收假\n[熱度]12345\n[摘要]大家都在塞車
#訊息1\n[名稱]半夜讀書\n[類型]direct\n[未讀]是\n[訊息1作者]半夜讀書\n[訊息1方向]incoming\n[訊息1時間]昨天 21:14\n[訊息1正文]書還你了
#我的${old ? "微博" : "Threads"}1\n[作者]阿澈\n[身份]本人\n[正文]渡輪又晚點\n[圖示]⛴\n[轉發]0\n[留言數]2\n[點讚]88\n[留言1作者]晚睡協會\n[留言1內容]我也在等`;
async function read(old: boolean): Promise<Rec> {
    const { id } = newChar({ name: "阿澈" });
    setModel(() => raw(old));
    return (await generateCheckPhoneAppBatch(id, ["weibo"])).items[0]!.payload as Rec;
}

async function open(payload: Rec) {
    const host = mountFile("components/checkphone/checkphone-weibo-page.tsx", "CheckPhoneWeiboPage", {
        "@/lib/checkphone-storage": { loadPhoneSnapshot: async () => ({ payload, updatedAt: "2026-01-01T00:00:00Z" }) },
        "@/lib/checkphone-refresh-tracker": { isCheckPhoneRefreshing: () => false, takeCheckPhoneFailure: () => null, subscribeCheckPhoneRefresh: () => () => { } },
        "@/lib/bilingual-text": bilingual, "@/lib/checkphone-text-compat": compat,
        "@/components/checkphone/checkphone-bilingual-text": { CheckPhoneBilingualText: "BT", normalizeCheckPhoneText: (v: string) => v },
        "lucide-react": new Proxy({}, { get: (_, key) => String(key) }),
    });
    const view = () => host.render({ character: { id: "甲", name: "阿澈" }, onBack() { } });
    view(); await tick();
    /** 畫面上的字，連小元件一起展開 */
    const words = (node: any): string => Array.isArray(node) ? node.map(words).join("") : node && typeof node === "object" ? typeof node.type === "function" ? words(node.type(node.props)) : node.type === "BT" ? node.props.text : words(node.props?.children) : typeof node === "string" || typeof node === "number" ? String(node) : "";
    const text = () => words(host.out.CheckPhoneWeiboPage ? view()[0] : null);
    const press = (label: string) => (view().find(n => n.type === "button" && (n.props["aria-label"] === label || words(n.props.children) === label))!.props.onClick(), text());
    return { view, text, press, out: host.out };
}

test("新舊標籤讀到一樣的內容", async () => {
    const now = await read(false), old = await read(true);
    assert.deepEqual(now, old);
    assert.equal(now.profile.followingCount, 12); assert.equal(now.trendingTopics[0].title, "連假收假"); assert.equal(now.homePosts[0].comments[1].replyToCommentId, "home_post_1_comment_1");
});

test("存著的舊出廠指令送出時換成新的，自己改過的那行不動", () => {
    const wrap = (...lines: string[]) => ["<checkphone_weibo_instruction>", ...lines, "</checkphone_weibo_instruction>"].join("\n");
    const mine = "- #熱搜 只要三條。";
    const out = currentPresetText("checkphone_weibo", wrap("[關注]數字", "#熱搜1", "[摘要]熱搜摘要", "- 讓部分微博、熱搜和訊息自然推進，但不要徹底重置成陌生帳號", mine));
    assert.equal(out, wrap("[追蹤]數字", "#熱門話題1", "[摘要]熱門話題摘要", "- 讓部分Threads、熱門話題和訊息自然推進，但不要徹底重置成陌生帳號", mine));
    // 別的 App 的同一行照舊
    assert.match(currentPresetText("checkphone_xiaohongshu", "<checkphone_xiaohongshu_instruction>\n[關注]數字\n</checkphone_xiaohongshu_instruction>"), /\[關注\]數字/);
});

test("四頁都看得到存著的內容；沒有存的不編", async () => {
    const page = await open(await read(false));
    assert.match(page.text(), /巷口咖啡店家第一杯比較甜☕1\.2萬305/);
    assert.match(page.press("搜尋"), /連假收假大家都在塞車1\.2萬 則討論/);
    const activity = page.press("動態");
    assert.match(activity, /晚睡協會回覆了你的串文我也在等渡輪又晚點/); assert.match(activity, /海風回覆了你的留言我也要/); assert.match(activity, /88 個讚/);
    assert.match(page.press("私訊"), /半夜讀書昨天 21:14書還你了/);
    const mine = page.press("個人檔案");
    assert.match(mine, /港口的風@harbor.*等船3,400 位粉絲・追蹤 12 人串文回覆/); assert.match(mine, /渡輪又晚點/);
    assert.match(page.press("回覆"), /第一杯比較甜.*留一杯給我/);
    for (const word of ["來自", "首評", "紅包", "線上", "影片", "熱搜"]) assert.ok(!readFileSync("components/checkphone/checkphone-weibo-page.tsx", "utf8").includes(`>${word}`), word);
});

test("很舊、缺欄位的存檔也打得開；沒有回覆就沒有那個分頁", async () => {
    const payload = await read(true);
    delete payload.messageOverview;
    payload.homePosts[0].comments = []; payload.profile.bio = ""; payload.profile.handle = "";
    const page = await open(payload), mine = page.press("個人檔案");
    assert.match(mine, /追蹤 12 人串文/); assert.doesNotMatch(mine, /人串文回覆/);
    payload.messageOverview = { mentionsCount: 1, commentsCount: 0, likesCount: 12000 };
    assert.match((await open(payload)).press("動態"), /新的通知：提及 1・讚 1\.2萬/);
    for (const [label, want] of [["328萬", "328萬 則討論"], ["9,876", "9,876 則討論"], ["正在燒", "正在燒"]]) assert.equal(page.out.formatTopicHeat(label), want);
});
