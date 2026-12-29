// 查手機重看存著的朋友圈：配圖、圖說、留言都照貼文現在的樣子，存檔不動
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as cp from "../../lib/checkphone-engine";
import type { CheckPhoneChatPayload } from "../../lib/checkphone-config";
import { addMomentComment, addMomentPost, getAllPosts, saveMomentPosts, toggleMomentLike, updateMomentComment, updateMomentPost } from "../../lib/moments-storage";

const CHAT = "#補充會話1\n[名稱]小安\n[訊息1方向]incoming\n[訊息1正文]明天見\n#補充動態1\n[作者]小安\n[正文]補的動態";

function setup() {
    const { id } = newChar();
    globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { content: CHAT }, finish_reason: "stop" }] }), { status: 200 })) as never;
    return {
        id,
        post: (more = {}, authorType = "user") => addMomentPost({ authorType, authorId: authorType === "user" ? "user" : id, visibility: [id], content: "陽台的花", ...more } as never)!,
        comment: (postId: string, content: string, more = {}) => addMomentComment({ postId, authorType: "user", authorId: "user", content, ...more } as never),
        // 和真的存檔一樣是另一份
        keep: async () => structuredClone((await cp.generateCheckPhoneChat(id)).payload!) as CheckPhoneChatPayload,
        look: (payload: CheckPhoneChatPayload) => {
            const before = structuredClone(payload);
            const next = cp.recheckCheckPhoneChatPayload(id, payload);
            assert.deepEqual(payload, before, "存檔不動");
            return next;
        },
    };
}

test("圖說拿掉、改寫後，舊快照跟著現在的貼文；圖文都沒了就不再標有圖", async () => {
    const r = setup(), post = r.post({ photoDescription: "舊的圖說" });
    const kept = await r.keep();
    assert.equal(r.look(kept).momentsFeed[0].photoDescription, "舊的圖說");
    updateMomentPost(post.id, { photoDescription: "新的圖說" });
    assert.equal(r.look(kept).momentsFeed[0].photoDescription, "新的圖說");
    updateMomentPost(post.id, { photoDescription: undefined });
    const next = r.look(kept).momentsFeed[0];
    assert.ok(!JSON.stringify(next).includes("圖說"));
    assert.equal(next.mediaLabel, "文字");
});

test("換圖後舊快照只指向新圖，拿掉圖就沒有圖", async () => {
    const r = setup(), post = r.post({ photoUrl: "asset://old" });
    const kept = await r.keep();
    updateMomentPost(post.id, { photoUrl: "asset://new" });
    const next = r.look(kept).momentsFeed[0];
    assert.deepEqual([next.photoUrl, next.mediaLabel], ["asset://new", "有圖"]);
    updateMomentPost(post.id, { photoUrl: undefined });
    assert.equal(r.look(kept).momentsFeed[0].photoUrl, undefined);
});

test("改過的留言顯示最新內容，沒改的、作者、回覆對象和順序照舊", async () => {
    const r = setup(), post = r.post();
    const first = r.comment(post.id, "舊的留言"), second = r.comment(post.id, "沒改的留言", { replyToAuthorType: "user" });
    const kept = await r.keep();
    updateMomentComment(first.id, { content: " 新的留言 " });
    const next = r.look(kept).momentsFeed[0];
    assert.deepEqual(next.comments, kept.momentsFeed[0].comments.map(item => item.id === first.id ? { ...item, text: "新的留言" } : item));
    assert.deepEqual(next.comments.map(item => item.id), [first.id, second.id]);
});

test("角色自己的貼文也跟著原文；看不到、刪掉的不露出；補充動態和讚數照舊", async () => {
    const r = setup();
    const own = r.post({ photoDescription: "自己的舊圖說" }, "character"), hidden = r.post({ content: "藏起來的樹" }), erased = r.post({ content: "刪掉的草" });
    toggleMomentLike(own.id, "user", "user");
    const kept = await r.keep();
    const extra = kept.momentsFeed.filter(item => !item.id.startsWith("real_moment_"));
    assert.equal(extra.length, 1);
    // 角色補的動態沒有原文可對，圖說原樣留著
    extra[0].photoDescription = "補的圖說";
    updateMomentPost(own.id, { photoDescription: "自己的新圖說" });
    updateMomentPost(hidden.id, { visibility: [], photoDescription: "藏起來的圖說" });
    saveMomentPosts(getAllPosts().filter(post => post.id !== erased.id));
    const next = r.look(kept).momentsFeed;
    assert.deepEqual(next.map(item => item.id), [`real_moment_${own.id}`, extra[0].id]);
    assert.deepEqual([next[0].photoDescription, next[0].likeCountLabel], ["自己的新圖說", "1 贊"]);
    assert.deepEqual(next[1], extra[0]);
});
