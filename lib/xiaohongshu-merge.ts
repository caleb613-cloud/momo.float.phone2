// lib/xiaohongshu-merge.ts — 小紅書生成要等很久，等的時候她照樣會按讚、刪筆記、改設定。
// 生成的結果不能拿「開始那一刻」的整份狀態存回去，只能把這次新增的東西加到最新的狀態上。
import type { XiaohongshuComment, XiaohongshuNote, XiaohongshuNotification, XiaohongshuState } from "./xiaohongshu-types";

function addMissing(existing: string[], base: string[], next: string[]): string[] {
  const added = next.filter(name => !base.includes(name) && !existing.includes(name));
  // 新的放前面：存檔只留前兩個名字
  return added.length > 0 ? [...added, ...existing].slice(0, 2) : existing;
}

function unionIds(a?: string[], b?: string[]): string[] | undefined {
  return a || b ? Array.from(new Set([...(a ?? []), ...(b ?? [])])) : undefined;
}

/** 這次新增的留言接到現在的上面：回覆已刪留言的不收，撞到別則的編號就換一個 */
function addComments(base: XiaohongshuComment[], next: XiaohongshuComment[], latest: XiaohongshuComment[]) {
  const baseIds = new Set(base.map(comment => comment.id));
  const kept = new Map(latest.map(comment => [comment.id, comment]));
  const gone = new Set(base.filter(comment => !kept.has(comment.id)).map(comment => comment.id));
  const renamed = new Map<string, string>();
  const added: XiaohongshuComment[] = [];
  const dropped: XiaohongshuComment[] = [];
  let repeated = 0;
  for (const comment of next) {
    if (baseIds.has(comment.id)) continue;
    const parent = comment.replyToCommentId;
    if (parent && gone.has(parent)) {
      gone.add(comment.id);
      dropped.push(comment);
      continue;
    }
    const same = kept.get(comment.id);
    if (same && same.authorName === comment.authorName && same.text === comment.text) {
      repeated += 1;
      continue;
    }
    let id = comment.id;
    for (let n = 2; kept.has(id); n += 1) id = `${comment.id}_${n}`;
    if (id !== comment.id) renamed.set(comment.id, id);
    const replyToCommentId = parent && (renamed.get(parent) ?? parent);
    const placed = id === comment.id && replyToCommentId === parent ? comment : { ...comment, id, replyToCommentId };
    kept.set(id, placed);
    added.push(placed);
  }
  return { added, dropped, renamed, skipped: dropped.length + repeated };
}

const commentKey = (noteId: string, commentId: string) => JSON.stringify([noteId, commentId]);

function mergeNote(base: XiaohongshuNote, next: XiaohongshuNote, latest: XiaohongshuNote, dropped: Set<string>, renamed: Map<string, string>): XiaohongshuNote {
  if (base === next) return latest;
  const comments = addComments(base.comments, next.comments, latest.comments);
  for (const comment of comments.dropped) dropped.add(commentKey(latest.id, comment.id));
  for (const [from, to] of comments.renamed) renamed.set(commentKey(latest.id, from), to);
  const likedByCharacterIds = unionIds(latest.likedByCharacterIds, next.likedByCharacterIds);
  const savedByCharacterIds = unionIds(latest.savedByCharacterIds, next.savedByCharacterIds);
  return {
    ...latest,
    likeCount: Math.max(0, latest.likeCount + next.likeCount - base.likeCount),
    saveCount: Math.max(0, latest.saveCount + next.saveCount - base.saveCount),
    commentCount: Math.max(0, latest.commentCount + next.commentCount - base.commentCount - comments.skipped),
    recentLikeNames: addMissing(latest.recentLikeNames, base.recentLikeNames, next.recentLikeNames),
    recentSaveNames: addMissing(latest.recentSaveNames, base.recentSaveNames, next.recentSaveNames),
    comments: [...latest.comments, ...comments.added],
    ...(likedByCharacterIds ? { likedByCharacterIds } : {}),
    ...(savedByCharacterIds ? { savedByCharacterIds } : {}),
    updatedAt: Date.parse(latest.updatedAt) > Date.parse(next.updatedAt) ? latest.updatedAt : next.updatedAt,
  };
}

/** base＝這次生成開始前的狀態，next＝加上生成結果，latest＝現在存著的 */
export function mergeXiaohongshuGenerated(base: XiaohongshuState, next: XiaohongshuState, latest: XiaohongshuState): XiaohongshuState {
  const baseNotes = new Map(base.notes.map(note => [note.id, note]));
  const nextNotes = new Map(next.notes.map(note => [note.id, note]));
  const latestIds = new Set(latest.notes.map(note => note.id));
  const deleted = new Set(base.notes.filter(note => !latestIds.has(note.id)).map(note => note.id));
  const baseNotices = new Set([...base.notifications, ...latest.notifications].map(notice => notice.id));
  const accountKey = (account: { type: string; id: string }) => `${account.type}:${account.id}`;
  const followers = new Set([...base.socialGraph.followers, ...latest.socialGraph.followers].map(accountKey));
  const newFollowers = next.socialGraph.followers.filter(account => !followers.has(accountKey(account)));
  const dropped = new Set<string>();
  const renamed = new Map<string, string>();
  const notes = latest.notes.map(note => {
    const before = baseNotes.get(note.id);
    const after = nextNotes.get(note.id);
    return before && after ? mergeNote(before, after, note, dropped, renamed) : note;
  });
  // 沒收的回覆，它的通知也不留；留言換了編號，通知跟著換
  const placeNotice = (notice: XiaohongshuNotification): XiaohongshuNotification[] => {
    if (!notice.noteId || !notice.commentId) return [notice];
    const key = commentKey(notice.noteId, notice.commentId);
    if (dropped.has(key)) return [];
    const commentId = renamed.get(key);
    return [commentId ? { ...notice, commentId } : notice];
  };
  return {
    ...latest,
    notes: [
      ...next.notes.filter(note => !baseNotes.has(note.id) && !latestIds.has(note.id)),
      ...notes,
    ],
    notifications: [
      ...next.notifications.filter(notice => !baseNotices.has(notice.id) && !(notice.noteId && deleted.has(notice.noteId))).flatMap(placeNotice),
      ...latest.notifications,
    ],
    ...(newFollowers.length > 0 ? {
      profile: { ...latest.profile, followerCount: latest.socialGraph.followers.length + newFollowers.length },
      socialGraph: { ...latest.socialGraph, followers: [...newFollowers, ...latest.socialGraph.followers] },
    } : {}),
  };
}
