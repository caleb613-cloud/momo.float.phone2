// lib/feeling-aftermath.ts — 情緒的餘波：吵架、受傷、很感動之後，那份心情會留一陣子再慢慢淡掉。
// 不多打 API：真的有情緒時才請他在同一次回覆裡順便記一行〔餘波：情緒｜為什麼｜輕重〕，字一進來就拿掉，
// 訊息、通知、記憶、匯出都看不到；寫壞了就當沒有。輕重由他照自己的個性選（放得下得快還是慢）。
// 跟心情評估（mood-tracker）是兩回事：那個要另外開、每輪多打一次、只有高低沒有原因。
// 每筆都記著「回的是哪一則」：重新生成、刪掉那則之後，那筆自然就不算。
import { kvGet, kvSet } from "./kv-db";
import { loadChatMessages, loadChatSessions, type ChatMessage } from "./chat-storage";
import { isCharacterGone } from "./gone";
import { describeGapPlain } from "./chat-alive";
import { readFeelingMark, type FeelingMark } from "./feeling-mark";
import { canon, sharesMatter } from "./memory-stance";

export const FEELING_AFTERMATH_KEY = "float_feeling_aftermath_v1";
const HOUR = 3_600_000;
/** 輕重 1～3 各留多久 */
const HOLD_MS: Record<number, number> = { 1: 6 * HOUR, 2: 30 * HOUR, 3: 72 * HOUR };
const KEEP = 6;
/** 對照「還在不在」時最多往回看幾則 */
const LOOK_BACK = 400;

export type FeelingRecord = { after: string; at: number } & FeelingMark;

// ── 存起來 ─────────────────────────────

function readAll(): Record<string, FeelingRecord[]> {
  try {
    const saved: unknown = JSON.parse(kvGet(FEELING_AFTERMATH_KEY) || "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, FeelingRecord[]> : {};
  } catch { return {}; }
}
const isRecord = (item: unknown): item is FeelingRecord => {
  const r = item as Partial<{ after: string; at: number; over: boolean; feeling: string; why: string; weight: number }> | null;
  return !!r && typeof r.after === "string" && Number.isFinite(r.at)
    && (r.over === true || (typeof r.feeling === "string" && typeof r.why === "string" && (r.weight === 1 || r.weight === 2 || r.weight === 3)));
};
const recordsOf = (characterId: string): FeelingRecord[] => {
  const own = readAll()[characterId];
  return Array.isArray(own) ? own.filter(isRecord) : [];
};
function write(characterId: string, records: FeelingRecord[]): void {
  const all = readAll();
  if (records.length) all[characterId] = records.slice(-KEEP);
  else if (characterId in all) delete all[characterId];
  else return;
  kvSet(FEELING_AFTERMATH_KEY, JSON.stringify(all));
}

/** 回的是這幾則的那幾筆；重新生成的每一版各自帶著（reply-versions.ts） */
export const feelingsAt = (characterId: string, after: ReadonlySet<string>): FeelingRecord[] => recordsOf(characterId).filter(item => after.has(item.after));
/** 換一版：這幾則原本記的拿掉，換成那一版的；那一版沒記就是沒有 */
export function putFeelingsAt(characterId: string, after: ReadonlySet<string>, records: readonly FeelingRecord[]): void {
  const rest = recordsOf(characterId).filter(item => !after.has(item.after));
  write(characterId, [...rest, ...records.filter(isRecord)]);
}

/** 刪角色時一起清掉 */
export const clearFeelingAftermath = (characterId: string): void => write(characterId, []);

const isTurn = (m: Pick<ChatMessage, "role">) => m.role === "user" || m.role === "assistant";
const savedTurns = (characterId: string): ChatMessage[] => {
  const session = loadChatSessions().find(item => item.contactId === characterId && !item.isGroup);
  return session ? loadChatMessages(session.id, LOOK_BACK).filter(isTurn) : [];
};
/** 這次回的是哪一則：送出去的聊天裡，最後一則真的有存的 */
export function replyAnchor(history: readonly ChatMessage[], saved: readonly ChatMessage[]): string {
  const ids = new Set(saved.map(item => item.id));
  for (let i = history.length - 1; i >= 0; i -= 1) if (ids.has(history[i].id)) return history[i].id;
  return "";
}

/** 那次的回覆還在不在：記下之後她又開口，後面那些就是在回別句，不能拿來抵 */
function repliedThen(saved: readonly ChatMessage[], record: FeelingRecord, at: number, until: number): boolean {
  for (const item of saved.slice(at + 1, until + 1)) {
    if (item.role === "user" && Date.parse(item.createdAt) >= record.at) return false;
    if (item.role === "assistant" && !item.isRetracted) return true;
  }
  return false;
}

type Live = Extract<FeelingRecord, { feeling: string }>;
const leftOf = (record: Live, now: number) => 1 - Math.max(0, now - record.at) / HOLD_MS[record.weight];

/** 現在還留著的那份心情；沒有、淡掉了、已經和好都回 null。 */
export function currentFeeling(characterId: string, history: readonly ChatMessage[] | null, now = Date.now()): Live | null {
  const records = recordsOf(characterId);
  if (!records.length) return null;
  const saved = savedTurns(characterId);
  const anchor = history ? replyAnchor(history, saved) : "";
  const until = anchor ? saved.findIndex(item => item.id === anchor) : saved.length - 1;
  const oldest = Date.parse(saved[0]?.createdAt ?? "") || 0;
  for (const record of [...records].reverse()) {
    const at = saved.findIndex(item => item.id === record.after);
    if (at < 0) {
      // 那則被刪了就不算；太早以前、不在這次看的範圍裡的照算
      if (saved.length < LOOK_BACK || !record.after || record.at >= oldest) continue;
    } else if (!repliedThen(saved, record, at, until)) continue; // 正在重新生成的就是這一則，或那次沒回成
    if ("over" in record) return null;
    return leftOf(record, now) > 0 ? record : null;
  }
  return null;
}

/** 讓他有這份心情的那幾句她收回了：心情還在，原因不再寫出來 */
function reasonRetracted(characterId: string, record: Live): boolean {
  const saved = savedTurns(characterId), at = saved.findIndex(item => item.id === record.after);
  if (at < 0) return false;
  let from = at;
  while (from > 0 && saved[from - 1].role === "user") from -= 1;
  return saved.slice(0, at + 1).some((item, i) => item.isRetracted && item.role === "user"
    && (i >= from || sharesMatter(canon(record.why), canon(item.content ?? ""))));
}

/** 一次回覆收完：記下他寫的；沒寫就把同一則以前那次的拿掉（重新生成過）。 */
export function keepFeeling(characterId: string, history: readonly ChatMessage[], mark: FeelingMark | null, now = Date.now()): void {
  if (!characterId || isCharacterGone(characterId)) return;
  const records = recordsOf(characterId);
  if (!mark && !records.length) return;
  const after = replyAnchor(history, savedTurns(characterId));
  const rest = records.filter(item => item.after !== after && now - item.at < 96 * HOUR);
  const next = [...rest];
  if (mark && after) {
    const before = currentFeeling(characterId, history, now);
    // 同一份心情沒有變重又寫了一次：照原本的時間繼續淡，不重新算起
    const same = "feeling" in mark && before && before.feeling === mark.feeling && mark.weight <= before.weight;
    if (!same && !("over" in mark && !before)) next.push({ after, at: now, ...mark });
  }
  if (next.length !== records.length || next.some((item, i) => item !== records[i])) write(characterId, next);
}

// ── 提示詞（只放規則，不放例句） ─────────────────────────────

const HEAD = "### 記下心情的餘波";

const STRONG = /吵架|分手|冷戰|生氣|氣死|討厭你|不理你|不想理你|受夠|失望|委屈|難過|傷心|心痛|心寒|受傷|騙我|騙你|背叛|吃醋|對不起|道歉|原諒|和好|哭|害怕|擔心死|捨不得|感動|我愛你|愛你|在一起/;
/** 這幾則看起來有明顯的情緒（本機字面判斷）：她剛說的、他上一輪的內心，或他的狀態值一下子差很多 */
export function looksEmotional(history: readonly ChatMessage[]): boolean {
  const recent = history.filter(item => isTurn(item) && !item.isRetracted).slice(-6);
  if (recent.some(item => STRONG.test(item.role === "user" ? item.content ?? "" : `${item.content ?? ""}\n${item.innerMonologue ?? ""}`))) return true;
  const values = history.filter(item => item.role === "assistant" && !item.isRetracted && item.stateValues?.length).slice(-2).map(item => item.stateValues!);
  return values.length === 2 && values[1].some(value => {
    const before = values[0].find(item => item.name === value.name);
    return !!before && Math.abs(Number(value.value) - Number(before.value)) >= 15;
  });
}

/** 請他記的那段；看不出情緒、也沒有留著的就不附，提示詞跟以前一字不差。 */
export function buildFeelingRule(characterId: string, history: readonly ChatMessage[], now = Date.now()): string {
  const current = currentFeeling(characterId, history, now);
  if (!current && !looksEmotional(history)) return "";
  return [
    HEAD,
    "- 這次對話讓你有明顯的情緒時，在整個回覆的最後另起一行寫〔餘波：情緒｜為什麼｜輕重〕。情緒用幾個字；為什麼用一句話，20 字內；輕重照你的個性放下得快或慢選一個數字：1 是幾個小時就過了，2 是會留到隔天，3 是會留兩三天。",
    current ? "- 已經和好、講開，或你自己放下了，就改寫〔餘波：放下〕。原本那份心情沒有變重、也沒有換成別的，不用再寫。" : "",
    "- 平常的聊天不寫。對方看不到這一行；禁止為了它改變要說的話，禁止寫在內心、狀態列或一則的中間，一次最多寫一個。",
  ].filter(Boolean).join("\n");
}

type AnyMessage = { content?: unknown };
export const isFeelingRule = (message: AnyMessage): boolean => typeof message.content === "string" && message.content.startsWith(HEAD);
/** 這次送出去的提示詞有沒有請他記 */
export const asksForFeeling = (messages: readonly AnyMessage[]): boolean => messages.some(({ content }) => typeof content === "string"
  ? content.includes(HEAD)
  : Array.isArray(content) && content.some(item => typeof (item as { text?: unknown })?.text === "string" && (item as { text: string }).text.includes(HEAD)));

/** 還留著的那份心情。canSay：原因裡有她說過不要再提的事就不寫原因；她收回的那句也是。 */
export function buildFeelingLine(characterId: string, name: string, history: readonly ChatMessage[], now = Date.now(), canSay: (text: string) => boolean = () => true): string {
  const record = currentFeeling(characterId, history, now);
  if (!record) return "";
  const left = leftOf(record, now);
  const when = describeGapPlain(now - record.at);
  const much = left > 2 / 3 ? "現在還很明顯" : left > 1 / 3 ? "現在消了一些，還沒完全過去" : "現在只剩一點";
  return [
    "### 還留在你心裡的情緒",
    `- ${when ? `${when}前` : "剛才"}${canSay(record.why) && !reasonRetracted(characterId, record) ? `，因為「${record.why}」` : ""}，你的心情是「${record.feeling}」，${much}。`,
    `- 照${name}的個性消化它，讓它自然影響這次的語氣、話多話少和主動開口時說的內容。對方換了話題不會馬上歸零；但禁止每則都提，也不用說明自己在消化情緒。`,
    "- 禁止冷暴力、故意不回、搞失聯、情緒勒索、逼對方道歉。對方問正事、不舒服或需要幫忙時，照樣好好回。",
  ].join("\n");
}

// ── 字一進來就拿掉，等這次回覆收完再記 ─────────────────────────────

const waiting = new Map<string, FeelingMark>();
export function takeFeelingMark(raw: string, sessionId: string | undefined, loose: boolean): string {
  const { text, mark } = readFeelingMark(raw, loose);
  // 只有那一行、沒有說話的不算
  if (sessionId && mark && text.trim()) waiting.set(sessionId, mark);
  return text;
}
export function takeWaitingFeeling(sessionId: string): FeelingMark | null {
  const mark = waiting.get(sessionId) ?? null;
  waiting.delete(sessionId);
  return mark;
}
