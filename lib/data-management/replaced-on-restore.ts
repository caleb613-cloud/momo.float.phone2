// 還原時：手機上已經重新生成、換成新版的那幾則，備份裡的舊版不加回來。認不出來的一律照舊加。
import { kvKeysWithPrefix } from "../kv-db";
import { parseReplyVersions, readReplyVersions, REPLY_VERSIONS_PREFIX, type ReplyVersion, type ReplyVersions } from "../reply-versions-store";
import { findReplaced, readReplaced, replacedPair, replacedSessionIds, replyTokens, type ReplacedReply, type ReplyIds } from "../replaced-replies";

const NONE: ReadonlySet<string> = new Set();
const read = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const messagesOf = (db: IDBDatabase) => db.transaction("messages", "readonly").objectStore("messages");
const idsIn = async (db: IDBDatabase, ids: readonly string[]): Promise<Set<string>> => {
  if (!ids.length) return new Set();
  const store = messagesOf(db);
  const rows = await Promise.all(ids.map((id) => read(store.get(id))));
  return new Set(ids.filter((_, index) => rows[index] !== undefined));
};
/** 這個聊天室現在有的：訊息編號、同一次回覆的編號 */
const tokensIn = async (db: IDBDatabase, sessionId: string): Promise<Set<string>> => new Set(replyTokens(await read(messagesOf(db).index("sessionId").getAll(sessionId)) as ReplyIds[]));

/** 記下來的，加上最近一次重新生成那一輪留著的版本（更新前就重試的只有這份） */
function entriesOf(sessionId: string): ReplacedReply[] {
  const saved = readReplyVersions(sessionId);
  const now = saved && !saved.pending ? saved.versions[saved.current].messages : null;
  return [...readReplaced(sessionId), ...(now ? saved!.versions.map((item) => replacedPair(item.messages, now)).filter((item): item is ReplacedReply => item !== null) : [])];
}

/** 備份裡哪幾則不要加回來。手機上本來就有的不在裡面；中間出錯就當作都認不出來 */
export async function replacedInBackup(db: IDBDatabase, records: ReadonlyArray<{ value: unknown }>): Promise<ReadonlySet<string>> {
  try {
    const sessions = new Set([...replacedSessionIds(), ...kvKeysWithPrefix(REPLY_VERSIONS_PREFIX).map((key) => key.slice(REPLY_VERSIONS_PREFIX.length))]);
    if (!sessions.size || !db.objectStoreNames.contains("messages")) return NONE;
    const rows = records.map((record) => record.value as ReplyIds | null).filter((item): item is ReplyIds => typeof item?.id === "string");
    const inBackup = new Set(replyTokens(rows)), incoming = new Set(rows.map((item) => item.id)), skip = new Set<string>();
    for (const sessionId of sessions) {
      const entries = entriesOf(sessionId), listed = [...new Set(entries.flatMap((item) => item.gone))].filter((id) => incoming.has(id));
      if (!listed.length) continue;
      const here = await idsIn(db, listed), wanted = listed.filter((id) => !here.has(id));
      if (!wanted.length) continue;
      let found = findReplaced(wanted, entries, await idsIn(db, [...new Set(entries.flatMap((item) => item.by))]), inBackup);
      // 改過回覆內容的，訊息編號會換：整間讀一次，用同一次回覆的編號認
      if (found.size < wanted.length) found = findReplaced(wanted, entries, await tokensIn(db, sessionId), inBackup);
      for (const id of found) skip.add(id);
    }
    return skip;
  } catch (error) {
    console.warn("[還原] 查不到哪幾則重新生成過，照舊全部加回來", error);
    return NONE;
  }
}

/** 線下那一段整份存成一個清單，這裡先把被換掉的從備份那份拿掉 */
export function withoutReplacedTurns(sessionId: string, mine: string, backup: string): string {
  try {
    const own: unknown = JSON.parse(mine), incoming: unknown = JSON.parse(backup), entries = readReplaced(sessionId);
    if (!entries.length || !Array.isArray(own) || !Array.isArray(incoming)) return backup;
    const idsOf = (list: unknown[]) => list.map((item) => (item as ReplyIds | null)?.id).filter((id): id is string => typeof id === "string");
    const alive = new Set(idsOf(own)), skip = findReplaced(idsOf(incoming).filter((id) => !alive.has(id)), entries, alive, new Set(idsOf(incoming)));
    return skip.size ? JSON.stringify(incoming.filter((item) => !skip.has((item as ReplyIds | null)?.id ?? ""))) : backup;
  } catch { return backup; }
}

const same = (a: ReplyVersion, b: ReplyVersion): boolean => { const ids = new Set(replyTokens(a.messages)); return replyTokens(b.messages).some((token) => ids.has(token)); };
const holds = (group: ReplyVersions, version: ReplyVersion): boolean => group.versions.some((item, index) => index !== group.current && same(item, version));

/**
 * 覆蓋還原時，那一輪留著的版本要用哪一份：手機現在這版還在聊天裡就留手機的，不然換版本會切不回去。
 * 現在這版已經不在，或備份那份是後來的（手機這版在備份裡已經被換掉），照舊用備份的。
 */
export async function keepsPhoneVersions(openChat: () => Promise<IDBDatabase | null>, sessionId: string, backup: string): Promise<boolean> {
  const mine = readReplyVersions(sessionId);
  if (!mine) return false;
  if (mine.pending) return true; // 重新生成到一半，原本那版只在這裡
  const theirs = parseReplyVersions(backup), current = mine.versions[mine.current];
  if (theirs && holds(theirs, current) && !holds(mine, theirs.versions[theirs.current])) return false;
  const db = await openChat().catch(() => null);
  if (!db) return false;
  try {
    const here = await tokensIn(db, sessionId);
    return replyTokens(current.messages).some((token) => here.has(token));
  } catch { return false; } finally { db.close(); }
}
