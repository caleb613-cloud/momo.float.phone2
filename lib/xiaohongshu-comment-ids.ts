// 小紅書評論編號：模型用「評論N」指本次新生成的第 N 條，存檔時換成不會撞號的真實 ID。

export const GENERATED_COMMENT_REF_PREFIX = "__generated_comment_";

/** 解析時先記成「本次第 N 條」，等真正寫入時再換成實際 ID。 */
export function toGeneratedCommentRef(localNumber: number | string): string {
    return `${GENERATED_COMMENT_REF_PREFIX}${Number(localNumber)}`;
}

function parseGeneratedCommentRef(value: string | undefined): number | null {
    if (!value || !value.startsWith(GENERATED_COMMENT_REF_PREFIX)) return null;
    const n = Number(value.slice(GENERATED_COMMENT_REF_PREFIX.length));
    return Number.isFinite(n) ? n : null;
}

export type CommentIdPlan = { id: string; replyToCommentId?: string };

/**
 * 為本次新評論配 ID，並把「回覆本次第 N 條」換成那條的實際 ID。
 * - 新 ID 接在這則筆記現有最大編號之後，且避開所有已存在的 ID（刪過評論也不會撞號）。
 * - 對不上的本次編號（被剪掉、內容空白或寫錯）改掛 fallback，沒有就當一般評論。
 * - 其他回覆 ID 要真的在這則筆記裡才保留；指到不存在的留言一樣改掛 fallback，不會斷成獨立一則。
 */
export function planXiaohongshuCommentIds(
    noteId: string,
    existingIds: readonly string[],
    comments: ReadonlyArray<{ localNumber?: number; replyToCommentId?: string }>,
    fallbackReplyToCommentId?: string,
): CommentIdPlan[] {
    const real = new Set(existingIds);
    const used = new Set(existingIds);
    const prefix = `${noteId}_comment_`;
    let next = 1;
    for (const id of existingIds) {
        if (!id.startsWith(prefix)) continue;
        const n = Number(id.slice(prefix.length));
        // 大到加一也不會變的編號不拿來接，不然會一直停在同一號
        if (Number.isSafeInteger(n + 1) && n >= next) next = n + 1;
    }
    const ids = comments.map(() => {
        while (used.has(`${prefix}${next}`)) next += 1;
        const id = `${prefix}${next}`;
        used.add(id);
        next += 1;
        return id;
    });
    const byLocalNumber = new Map<number, string>();
    comments.forEach((comment, index) => {
        if (typeof comment.localNumber === "number" && !byLocalNumber.has(comment.localNumber)) {
            byLocalNumber.set(comment.localNumber, ids[index]);
        }
    });
    const plan = comments.map((comment, index): CommentIdPlan => {
        const generated = parseGeneratedCommentRef(comment.replyToCommentId);
        if (generated === null) return {
            id: ids[index],
            replyToCommentId: comment.replyToCommentId && real.has(comment.replyToCommentId) ? comment.replyToCommentId : comment.replyToCommentId && fallbackReplyToCommentId,
        };
        const target = byLocalNumber.get(generated);
        const replyToCommentId = target && target !== ids[index] ? target : fallbackReplyToCommentId;
        return { id: ids[index], replyToCommentId };
    });
    // 本次新留言互相回覆繞成一圈時，從其中一則斷開
    const byId = new Map(plan.map(item => [item.id, item]));
    for (const item of plan) {
        const seen = new Set([item.id]);
        for (let parent = item.replyToCommentId; parent; parent = byId.get(parent)?.replyToCommentId) {
            if (parent === item.id) { item.replyToCommentId = fallbackReplyToCommentId; break; }
            if (seen.has(parent)) break;
            seen.add(parent);
        }
    }
    return plan;
}
