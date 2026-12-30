// 查手機、朋友圈讀格式時「點讚」「點贊」兩種都認；只換標籤名，內文、留言、暱稱裡的字一個都不變（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { generateCheckPhoneAppBatch } from "../../lib/checkphone-engine";
import type { CheckPhoneAppId } from "../../lib/checkphone-config";

const BODY = "他說「點讚」還是「點贊」都行，記得點贊：謝謝，點讚：也謝謝";
const T = "2026-01-02T10:00:00+08:00";
// ◎ 是要換的標籤字，內文的「點讚」「點贊」照原樣
const xPost = (n: string) => `##${n}1\n[作者]小河\n[作者使用者名稱]@river\n[回覆對象]@river\n[原帖摘要]雨\n[正文]${BODY}\n[媒體描述]${BODY}\n[時間]${T}\n[回覆量]3\n[轉發量]4\n[點◎量]1890\n[瀏覽量]9萬\n[喜歡原因]${BODY}\n[感受]${BODY}`;
const dyPost = `##帖子1\n[博主]點讚小隊\n[帖子標題]點贊大賽\n[帖子正文]${BODY}\n[影片描述]${BODY}\n[圖示]🌧\n[發帖時間]${T}\n[時間]${T}\n[播放量]9萬\n[點◎量]1890\n[評論量]30\n[收藏量]20\n[評論1使用者名稱]點贊狂人\n[評論1內容]${BODY}\n[評論1時間]${T}`;
const social = (n: string) => `#${n}1\n[作者]點讚小隊\n[身份]路人\n[標題]點贊大賽\n[正文]${BODY}\n[圖示]🌧\n[轉發]5\n[評論數]30\n[點◎]1890\n[收藏]700\n[已◎]是\n[時間]${T}\n[小組]雨天小組\n[標籤]點讚、點贊\n[評論1作者]點贊狂人\n[評論1內容]${BODY}\n[評論1時間]${T}`;
const thread = `#訊息1\n[名稱]點讚小隊\n[型別]direct\n[標籤]私信\n[未讀]是\n[訊息1方向]incoming\n[訊息1內容]${BODY}\n[訊息1時間]${T}`;
const RAW: Partial<Record<CheckPhoneAppId, string>> = {
    x: `[暱稱]阿澈\n[使用者名稱]@che\n[簡介]${BODY}\n[關注]10\n[粉絲]20\n#帖子\n${xPost("帖子")}\n#回覆\n${xPost("回覆")}\n#媒體\n${xPost("媒體")}\n#喜歡\n${xPost("喜歡")}`,
    douyin: `[暱稱]阿澈\n[抖音號]che\n[簡介]${BODY}\n[獲◎]888\n[互關]1\n[關注]10\n[粉絲]20\n#作品\n${dyPost}\n#喜歡\n${dyPost}\n#收藏\n${dyPost}`,
    instagram: `[暱稱]阿澈\n[使用者名稱]che\n[簡介]${BODY}\n[關注]10\n[粉絲]20\n#帖子\n##帖子1\n[圖示]🌧\n[畫面描述]${BODY}\n[發帖時間]${T}\n[正文]${BODY}\n[點◎量]1890\n[評論量]30\n[分享量]4\n[評論1使用者名稱]點贊狂人\n[評論1內容]${BODY}\n[評論1時間]${T}\n[評論1點◎量]77`,
    douban: `#小組1\n[名稱]雨天小組\n[圖示]🌧\n[成員數]99\n[最近更新]${BODY}\n[更新時間]${T}\n${social("回覆帖子")}\n${social("釋出帖子")}`,
    xiaohongshu: `[暱稱]阿澈\n[簡介]${BODY}\n[關注]10\n[粉絲]20\n[◎藏]888\n[◎藏通知]66\n[新增關注]1\n[評論提及]2\n${social("首頁筆記")}\n${social("影片筆記")}\n[影片描述]${BODY}\n${social("我的筆記")}\n${thread}`,
    weibo: `[暱稱]阿澈\n[帳號]che\n[簡介]${BODY}\n[關注]10\n[粉絲]20\n[獲◎]888\n[提及通知]1\n[評論通知]2\n[點◎通知]66\n${social("首頁微博")}\n#熱搜1\n[標題]點讚還是點贊\n[熱度]99\n[摘要]${BODY}\n${thread}\n${social("我的微博")}`,
    youtube: ["觀看記錄", "稍後觀看", "◎過的影片"].map(n => `#${n}\n##影片1\n[標題]點贊大賽\n[頻道]點讚小隊\n[圖示]🌧\n[時間]${T}\n[時長]3:20\n[播放量]9萬\n[看到哪了]一半\n[當時狀態]${BODY}\n[喜歡原因]${BODY}\n[感受]${BODY}`).join("\n") + `\n#訂閱\n##頻道1\n[名稱]點讚小隊\n[標題]點讚小隊\n[圖示]🌧\n[粉絲]20\n[簡介]${BODY}`,
};
/** 只從標籤來的數字各要出現幾次：讀不到就會變 0 */
const EXPECT: Partial<Record<CheckPhoneAppId, Record<string, number>>> = {
    x: { 1890: 4 }, douyin: { 1890: 3, 888: 1 }, instagram: { 1890: 1, 77: 1 }, douban: { 1890: 4 },
    xiaohongshu: { 1890: 3, 888: 1, 66: 1, "\"liked\":true": 3 }, weibo: { 1890: 2, 888: 1, 66: 1 }, youtube: { youtube_liked_1: 1 },
};

for (const [appId, template] of Object.entries(RAW) as [CheckPhoneAppId, string][]) {
    test(`查手機 ${appId}：兩種標籤讀出來一樣，內文原字不變`, async () => {
        const { id } = newChar();
        const read = async (word: string) => {
            setModel(() => template.replaceAll("◎", word));
            const { items } = await generateCheckPhoneAppBatch(id, [appId]);
            assert.equal(calls.length, 1);
            return JSON.stringify(items[0]?.payload ?? items[0]?.error);
        };
        const [a, b] = [await read("贊"), await read("讚")];
        assert.equal(b, a);
        assert.ok(b.includes(BODY));
        for (const [value, times] of Object.entries(EXPECT[appId]!)) assert.equal(b.split(/^\d+$/.test(value) ? `:${value}` : value).length - 1, times, value);
    });
}

test("查手機 Reels：新標籤（創作者、追蹤、Reels帳號）和舊標籤（博主、關注、抖音號）讀出來一樣；獲讚、互關照收", async () => {
    const { id } = newChar(), old = RAW.douyin!.replaceAll("◎", "贊");
    const fresh = old.replaceAll("[博主]", "[創作者]").replaceAll("[關注]", "[追蹤]").replaceAll("[抖音號]", "[Reels帳號]").replaceAll("點贊量", "點讚量").replaceAll("評論", "留言").replaceAll("帖子", "貼文");
    const read = async (raw: string) => { setModel(() => raw); return (await generateCheckPhoneAppBatch(id, ["douyin"])).items[0]?.payload as any; };
    const [a, b] = [await read(old), await read(fresh)];
    assert.deepEqual(b, a);
    assert.deepEqual([b.profile.handle, b.profile.followingCount, b.profile.likesTotal, b.profile.mutualFollowCount], ["che", 10, 888, 1]);
    assert.deepEqual([b.likedVideos[0].authorName, b.savedVideos.length, b.works.length], ["點讚小隊", 1, 1]);
});

test("查手機聊天的補充動態：欄位寫法、一行寫法都認，讚數與內文正確", async () => {
    const { id } = newChar();
    const forms = [
        `#補充動態1\n[作者]小河\n[時間]剛剛\n[正文]${BODY}\n[點◎]12 贊\n[評論數]1 評論\n[評論1作者]點贊狂人\n[評論1內容]${BODY}`,
        `#補充動態\n[朋友圈] 小河 ${BODY}\n♡ 點◎：點讚小隊，小山\n💬 小山："${BODY}"`,
    ];
    for (const [index, form] of forms.entries()) {
        const read = async (word: string) => {
            setModel(() => form.replaceAll("◎", word));
            return (await generateCheckPhoneAppBatch(id, ["chat"])).items[0]?.payload as { moments?: { likeCountLabel: string; body: string }[] } | null;
        };
        const [a, b] = [await read("贊"), await read("讚")];
        const pick = (payload: typeof a) => JSON.stringify(payload).match(/"body":"[^"]*","mediaLabel".*?"likeCountLabel":"[^"]*"/)?.[0] ?? "";
        assert.equal(pick(b), pick(a));
        assert.ok(pick(b).includes(BODY), pick(b));
        assert.ok(pick(b).includes(index === 0 ? "12 贊" : "2 贊"), pick(b));
    }
});

test("朋友圈：[NPC點讚]、[NPC點贊] 都存進讚；暱稱、留言裡的字不變", async () => {
    const { startMomentsService, stopMomentsService } = await import("../../lib/moments-engine");
    const { addPendingReaction, loadMomentComments, loadMomentPosts, loadPendingReactions, saveMomentPosts } = await import("../../lib/moments-storage");
    const { id } = newChar();
    const result: unknown[] = [];
    for (const word of ["贊", "讚"]) {
        const postId = `p_${word}`;
        saveMomentPosts([{ id: postId, authorType: "character", authorId: id, content: BODY, likes: [], createdAt: new Date().toISOString() } as never]);
        setModel(() => `[NPC點${word}]\n點贊狂人, 點讚小隊\n[/NPC點${word}]\n[NPC評論]\n點贊狂人: ${BODY}\n[/NPC評論]`);
        addPendingReaction({ type: "npc_reaction", postId, characterId: id, fireAt: 0 });
        startMomentsService();
        for (let i = 0; i < 200 && loadPendingReactions().length; i++) await new Promise(r => setTimeout(r, 20));
        stopMomentsService();
        assert.equal(calls.length, 1);
        const post = loadMomentPosts().find(p => p.id === postId)!;
        assert.equal(post.content, BODY);
        result.push([post.likes.map(l => l.authorName), loadMomentComments(postId).map(c => [c.authorName, c.content])]);
    }
    assert.deepEqual(result[0], [["點贊狂人", "點讚小隊"], [["點贊狂人", BODY]]]);
    assert.deepEqual(result[1], result[0]);
});
