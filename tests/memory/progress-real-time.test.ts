// 記憶進度照實際時刻比：混了 Z 和 +08:00 兩種寫法時不漏、不重複帶（假資料）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadChatMessages, upsertImportedChatMessage } from "../../lib/chat-storage";
import { loadChatOfflineTurns, saveChatOfflineTurns } from "../../lib/chat-offline-storage";
import { kvGet } from "../../lib/kv-db";
import { lateMessageIds, noteLateMessage } from "../../lib/late-messages";
import { getLastSummarizedTimestamp, setLastSummarizedTimestamp } from "../../lib/memory-storage";
import { laterTimestamp } from "../../lib/memory-summary-status";
import { loadNativeTimeline } from "../../lib/short-term-assembler";

const T0 = Date.parse("2024-12-31T06:00:00Z");
const z = (h: number) => new Date(T0 + h * 3600_000).toISOString();
/** 同一個時刻，用別的時區寫 */
const zone = (h: number, offset: number) => new Date(T0 + (h + offset) * 3600_000).toISOString().slice(0, 19) + `${offset < 0 ? "-" : "+"}${String(Math.abs(offset)).padStart(2, "0")}:00`;

test("一批一批整理：每則剛好讀到一次，照實際先後；存著的資料一個字都不變", () => {
  const { id, sid } = newChar();
  const at = (i: number) => i % 3 === 0 ? zone(i, 8) : i % 3 === 1 ? z(i) : zone(i, -5);
  for (let i = 0; i < 24; i += 2) upsertImportedChatMessage({ id: `m${i}`, sessionId: sid, role: "user", content: `第${i}句`, status: "sent", createdAt: at(i) });
  saveChatOfflineTurns(sid, Array.from({ length: 12 }, (_, k) => ({ id: `t${k * 2 + 1}`, sessionId: sid, userContent: "在", assistantContent: "嗯", summary: "一起聊天", summaryTag: "summary", createdAt: at(k * 2 + 1) })));
  const stored = () => JSON.stringify([kvGet(`ai_phone_chat_offline_turns:${sid}`), loadChatMessages(sid), loadChatOfflineTurns(sid)]);
  const before = stored(), read: string[] = [];
  for (let round = 0; round < 20; round += 1) {
    const mark = getLastSummarizedTimestamp(id);
    const batch = loadNativeTimeline(id, mark ? { afterTimestamp: mark, includeLateMessages: true } : undefined).slice(0, 5);
    if (!batch.length) break;
    read.push(...batch.map(entry => entry.id.replace("chat_offline_projection_", "")));
    setLastSummarizedTimestamp(id, laterTimestamp(mark, batch[batch.length - 1].timestamp));
    assert.match(getLastSummarizedTimestamp(id)!, /Z$/);
  }
  assert.deepEqual(read, Array.from({ length: 24 }, (_, i) => `${i % 2 ? "t" : "m"}${i}`));
  assert.equal(stored(), before);
});

test("補進來的訊息照實際時刻認早晚：比進度早的記下，晚的不記", () => {
  const { id } = newChar();
  setLastSummarizedTimestamp(id, z(10));
  noteLateMessage([id], { id: "早", createdAt: zone(9, 8) });
  noteLateMessage([id], { id: "剛好", createdAt: zone(10, 8) });
  noteLateMessage([id], { id: "晚", createdAt: zone(11, -5) });
  assert.deepEqual([...lateMessageIds(id)], ["早", "剛好"]);
});
