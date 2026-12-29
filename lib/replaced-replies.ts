// lib/replaced-replies.ts — 重新生成時哪幾則被換掉、換成哪幾則。
// 換掉的那幾則已經從聊天紀錄拿掉，但較早的備份裡還有；還原時查這份，才不會新舊兩版並排。
// 只記編號，不記內容。每個聊天室一份，聊天室清空、刪掉時一起清。

import { kvGet, kvKeysWithPrefix, kvRemove, kvSet, registerDynamicPrefix } from "./kv-db";

export const REPLY_REPLACED_PREFIX = "float_reply_replaced_v1:";
registerDynamicPrefix(REPLY_REPLACED_PREFIX);
/** 每個聊天室最多記幾次；再多就丟最舊的，那幾則還原時照舊加回來 */
export const MAX_REPLACED = 200;

export type ReplacedReply = {
    /** 被換掉的編號 */
    gone: string[];
    /** 換成的編號，和同一次回覆的編號（改過回覆內容時訊息編號會換） */
    by: string[];
};
export type ReplyIds = { id: string; responseBatchId?: string; responseRoundId?: string };

export const replyTokens = (messages: readonly ReplyIds[]): string[] => [...new Set(messages.flatMap(item => [item.id, item.responseRoundId, item.responseBatchId]).filter((item): item is string => Boolean(item)))];

/** old 這版被 now 這版換掉；兩版都有的那幾則不算 */
export function replacedPair(old: readonly ReplyIds[], now: readonly ReplyIds[]): ReplacedReply | null {
    const kept = new Set(now.map(item => item.id)), mine = new Set(replyTokens(old));
    const gone = old.map(item => item.id).filter(id => !kept.has(id)), by = replyTokens(now).filter(token => !mine.has(token));
    return gone.length && by.length ? { gone, by } : null;
}

export function parseReplaced(raw: string | null): ReplacedReply[] {
    const ids = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every(item => typeof item === "string");
    try {
        const saved: unknown = JSON.parse(raw ?? "[]");
        return Array.isArray(saved) ? saved.filter((item): item is ReplacedReply => ids(item?.gone) && ids(item?.by)) : [];
    } catch { return []; }
}
export const readReplaced = (sessionId: string): ReplacedReply[] => parseReplaced(kvGet(REPLY_REPLACED_PREFIX + sessionId));

const without = (list: readonly ReplacedReply[], ids: ReadonlySet<string>): ReplacedReply[] => list
    .map(item => item.gone.some(id => ids.has(id)) ? { ...item, gone: item.gone.filter(id => !ids.has(id)) } : item).filter(item => item.gone.length > 0);

/** 現在用的是 now；olds 是被換掉的那幾版。換回舊版時，舊版自己那筆會拿掉 */
export function noteReplaced(sessionId: string, now: readonly ReplyIds[], olds: ReadonlyArray<readonly ReplyIds[]>): void {
    const pairs = olds.map(old => replacedPair(old, now)).filter((item): item is ReplacedReply => item !== null);
    const touched = new Set([...now.map(item => item.id), ...pairs.flatMap(item => item.gone)]);
    write(sessionId, [...without(readReplaced(sessionId), touched), ...pairs]);
}
function write(sessionId: string, list: readonly ReplacedReply[]): void {
    if (list.length) kvSet(REPLY_REPLACED_PREFIX + sessionId, JSON.stringify(list.slice(-MAX_REPLACED)));
    else clearReplaced(sessionId);
}
export function clearReplaced(sessionId: string): void {
    if (kvGet(REPLY_REPLACED_PREFIX + sessionId) !== null) kvRemove(REPLY_REPLACED_PREFIX + sessionId);
}
/** 重複的聊天室合併：訊息搬過去，這份也搬過去 */
export function moveReplaced(from: string, to: string): void {
    const list = readReplaced(from);
    clearReplaced(from);
    if (list.length) write(to, [...list, ...readReplaced(to)]);
}

/** 還原時兩邊都有這份：手機上的為準，備份裡手機不知道的才補 */
export function mergeReplaced(mine: string, backup: string): string {
    const own = parseReplaced(mine), known = new Set(own.flatMap(item => [...item.gone, ...item.by]));
    return JSON.stringify([...without(parseReplaced(backup), known), ...own].slice(-MAX_REPLACED));
}

/**
 * wanted 裡哪幾則是被換掉的：換成的那一版（或再後來換成的）現在還在手機上才算。
 * 換成的那一版備份裡也有，表示備份當時兩版就都在聊天裡，照備份的，不算。
 */
export function findReplaced(wanted: Iterable<string>, entries: readonly ReplacedReply[], alive: ReadonlySet<string>, inBackup: ReadonlySet<string>): Set<string> {
    const next = new Map<string, string[]>();
    for (const item of entries) for (const id of item.gone) next.set(id, [...next.get(id) ?? [], ...item.by]);
    return new Set([...wanted].filter(id => {
        const seen = new Set([id]), queue = [id];
        while (queue.length) for (const token of next.get(queue.pop()!) ?? []) {
            if (seen.has(token) || inBackup.has(token)) continue;
            if (alive.has(token)) return true;
            seen.add(token);
            queue.push(token);
        }
        return false;
    }));
}

export const replacedSessionIds = (): string[] => kvKeysWithPrefix(REPLY_REPLACED_PREFIX).map(key => key.slice(REPLY_REPLACED_PREFIX.length));
