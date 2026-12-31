// lib/peek-phone.ts — 他查你的手機：角色翻看使用者在 Float 內「勾選過」的生活片段並反應。
// 只在使用者手動按下時執行一次模型呼叫；只讀既有本機資料的短摘要，不含其他角色的聊天、記憶、金鑰。
import { cancelledPlanItems } from "./her-corrections";
import { toneAfter } from "./tone-rule";
import { BODY_NUMBERS_RULE } from "./plain-talk";
import { plainTalkAndRested } from "./rested-topics";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { createOrGetSession, loadChatMessages, loadChatSessions, pushChatMessage } from "./chat-storage";
import { NO_API_MESSAGE } from "./provider-error-text";
import { explainRequestFailure } from "./usage-log";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { isAiSelfCharacter } from "./real-world/prompt";
import { loadLedger, monthKey, summarizeMonth } from "./ledger";
import { dueWords, loadVocab } from "./vocab";
import { localDateString } from "./future-letters";
import { loadCalendarWeekPlan } from "./calendar-storage";
import { getWeekStartIso, timeToMinutes } from "./calendar-utils";
import { fillCardNames } from "./user-macro";
import { buildCompanionContext } from "./companion-context";
import { agreedMeetingCounts } from "./world-setting-priority";
import { clipText } from "./clip-text";
import { beginGenerationRun } from "./generation-runs";
import { isCharacterGone } from "./gone";
import { loadLinkedThreadsPosts } from "./threads-client";

export const PEEK_PREFS_KEY = "float_peek_prefs_v1";
export const PEEK_HISTORY_KEY = "float_peek_history_v1";
export const PEEK_UPDATED_EVENT = "float-peek-updated";
registerKvMigration(PEEK_PREFS_KEY);
registerKvMigration(PEEK_HISTORY_KEY);

export const PEEK_HISTORY_MAX = 20;
export const PEEK_STEPS_MIN = 2;
export const PEEK_STEPS_MAX = 5;
export const PEEK_SAW_MAX = 30;
export const PEEK_SAYS_MAX = 50;
export const PEEK_CLOSING_MAX = 60;
export const PEEK_FAIL_LINE = "他拿起手機又放下了（這次沒連上）";
export const PEEK_REMOTE_FAIL_LINE = "畫面沒有分享成功（這次沒連上）";

/** 不能見面：隔著螢幕分享畫面給他看 */
export function isRemotePeek(characterId: string): boolean {
  return !agreedMeetingCounts(characterId);
}

export function peekFailLine(characterId: string): string {
  return isRemotePeek(characterId) ? PEEK_REMOTE_FAIL_LINE : PEEK_FAIL_LINE;
}

// 與 cross-app-timeline.ts 相同的 kv 鍵（只讀）。
const MUSIC_RECENT_KEY = "float_music_recent_v1";

export const PEEK_SOURCE_IDS = ["music", "threads", "calendar", "ledger", "vocab"] as const;
export type PeekSourceId = (typeof PEEK_SOURCE_IDS)[number];
export const PEEK_SOURCE_LABELS: Record<PeekSourceId, string> = {
  music: "音樂",
  threads: "脆",
  calendar: "行事曆",
  ledger: "記帳本",
  vocab: "背單字",
};
export const PEEK_SOURCE_DESCS: Record<PeekSourceId, string> = {
  music: "最近聽的歌",
  threads: "你發的脆",
  calendar: "接下來的行程",
  ledger: "本月總數與分類，不含備註",
  vocab: "學了幾個、待複習幾個",
};

export type PeekPrefs = { enabled: boolean; sources: PeekSourceId[] };
export type PeekStep = { app: PeekSourceId; saw: string; says: string };
export type PeekRecord = {
  id: string;
  at: string; // ISO
  grabbed: boolean;
  steps: PeekStep[];
  closing: string;
  /** 見不到面時是分享畫面，不是拿著手機 */
  remote?: boolean;
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = kvGet(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function emit(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(PEEK_UPDATED_EVENT));
}

function isSourceId(v: unknown): v is PeekSourceId {
  return typeof v === "string" && (PEEK_SOURCE_IDS as readonly string[]).includes(v);
}

export function getPeekPrefs(characterId: string): PeekPrefs {
  const all = readJson<Record<string, Partial<PeekPrefs>>>(PEEK_PREFS_KEY, {});
  const p = all && typeof all === "object" ? all[characterId] : undefined;
  return {
    enabled: p?.enabled === true,
    sources: Array.isArray(p?.sources) ? p.sources.filter(isSourceId) : [],
  };
}

export function setPeekPrefs(characterId: string, prefs: PeekPrefs): void {
  // 關掉就是不給看了：還在等的那次作廢，再打開要重新按
  if (!prefs.enabled) dropPeekRun(characterId);
  const all = readJson<Record<string, PeekPrefs>>(PEEK_PREFS_KEY, {});
  const base = all && typeof all === "object" && !Array.isArray(all) ? all : {};
  kvSet(PEEK_PREFS_KEY, JSON.stringify({ ...base, [characterId]: { enabled: prefs.enabled, sources: prefs.sources.filter(isSourceId) } }));
  emit();
}

/** 沒綁私聊 API 無法生成；本體角色不開放。 */
export function canPeek(characterId: string): boolean {
  if (!characterId || isAiSelfCharacter(characterId)) return false;
  if (!loadCharacters().some(c => c.id === characterId)) return false;
  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  return !!(slot.apiConfigId && loadApiConfigs().some(c => c.id === slot.apiConfigId));
}

export function loadPeekHistory(characterId: string): PeekRecord[] {
  const all = readJson<Record<string, PeekRecord[]>>(PEEK_HISTORY_KEY, {});
  const list = all && typeof all === "object" ? all[characterId] : undefined;
  return Array.isArray(list) ? list : [];
}

function savePeekRecord(characterId: string, record: PeekRecord): void {
  const all = readJson<Record<string, PeekRecord[]>>(PEEK_HISTORY_KEY, {});
  const base = all && typeof all === "object" && !Array.isArray(all) ? all : {};
  const next = [record, ...(Array.isArray(base[characterId]) ? base[characterId] : [])].slice(0, PEEK_HISTORY_MAX);
  kvSet(PEEK_HISTORY_KEY, JSON.stringify({ ...base, [characterId]: next }));
  emit();
}

/** 刪角色時拿掉他的遞手機紀錄和分享授權；回傳的函式照原樣放回去 */
export function erasePeekData(characterId: string): () => void {
  dropPeekRun(characterId);
  const split = (all: Record<string, unknown>) => {
    const { [characterId]: mine, ...others } = all && typeof all === "object" ? all : {};
    return { mine, others };
  };
  const prefs = split(readJson(PEEK_PREFS_KEY, {}));
  const history = split(readJson(PEEK_HISTORY_KEY, {}));
  if (prefs.mine !== undefined) kvSet(PEEK_PREFS_KEY, JSON.stringify(prefs.others));
  if (history.mine !== undefined) kvSet(PEEK_HISTORY_KEY, JSON.stringify(history.others));
  emit();
  return () => {
    if (prefs.mine !== undefined) kvSet(PEEK_PREFS_KEY, JSON.stringify({ ...readJson<object>(PEEK_PREFS_KEY, {}), [characterId]: prefs.mine }));
    if (history.mine !== undefined) kvSet(PEEK_HISTORY_KEY, JSON.stringify({ ...readJson<object>(PEEK_HISTORY_KEY, {}), [characterId]: history.mine }));
    emit();
  };
}

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${clipText(text, max - 1)}…` : text;
}

/** 最少要看幾個：只有一個來源有內容時，一步就夠 */
export function peekStepsMin(sourceCount: number): number {
  return Math.min(PEEK_STEPS_MIN, Math.max(1, sourceCount));
}

type PlannedItem = { date: string; startTime: string; endTime?: string; title: string };

/** 還沒結束的行程，照日期和時間由近到遠；跨過午夜的算到隔天 */
export function upcomingItems<T extends PlannedItem>(items: T[], now: Date): T[] {
  const endOf = (item: T) => {
    const [y, mo, d] = item.date.split("-").map(Number);
    const end = item.endTime || item.startTime;
    const [h, mi] = (end || "23:59").split(":").map(Number);
    return new Date(y, mo - 1, d + (end && timeToMinutes(end) < timeToMinutes(item.startTime) ? 1 : 0), h, mi).getTime();
  };
  return items.filter(item => endOf(item) > now.getTime())
    .sort((a, b) => a.date.localeCompare(b.date) || timeToMinutes(a.startTime) - timeToMinutes(b.startTime) || a.startTime.localeCompare(b.startTime));
}

/** 各來源的短摘要；沒資料的來源不回傳（也就不會出現在可選 app 內）。 */
export function collectPeekSummaries(sources: readonly PeekSourceId[], now: Date = new Date(), /** 誰在看：跟他說過取消的不列 */ characterId = ""): Partial<Record<PeekSourceId, string>> {
  const out: Partial<Record<PeekSourceId, string>> = {};
  for (const id of sources) {
    try {
      if (id === "music") {
        const list = readJson<{ title?: string; artist?: string }[]>(MUSIC_RECENT_KEY, []);
        const lines = (Array.isArray(list) ? list : []).filter(p => p?.title).slice(0, 5)
          .map(p => `《${clip(p.title ?? "", 24)}》${p.artist ? `－${clip(p.artist, 12)}` : ""}`);
        if (lines.length) out.music = `最近聽：${lines.join("、")}`;
      } else if (id === "threads") {
        const lines = loadLinkedThreadsPosts().slice(0, 25).filter(p => p?.text?.trim()).slice(0, 3)
          .map(p => `「${clip(p.text ?? "", 24)}」`);
        if (lines.length) out.threads = `最近發的脆：${lines.join("、")}`;
      } else if (id === "calendar") {
        // 照日期加七天：換日光時間那週不是剛好 168 小時
        const nextWeek = new Date(now);
        nextWeek.setDate(nextWeek.getDate() + 7);
        const plans = [getWeekStartIso(now), getWeekStartIso(nextWeek)]
          .map(w => loadCalendarWeekPlan("user", "self", w));
        const coming = upcomingItems(plans.flatMap(p => p?.items ?? []), now);
        const off = new Set(characterId ? cancelledPlanItems(characterId, coming, now.getTime()) : []);
        const items = coming.filter(item => !off.has(item)).slice(0, 4)
          .map(i => `${i.date.slice(5)} ${i.startTime} ${clip(i.title, 16)}`);
        if (items.length) out.calendar = `接下來的行程：${items.join("；")}`;
      } else if (id === "ledger") {
        const s = summarizeMonth(loadLedger().entries, monthKey(now));
        if (s.spent || s.income) {
          const cats = s.byCategory.slice(0, 3).map(c => `${c.category}${c.amount}`).join("、");
          out.ledger = `本月支出 ${s.spent}、收入 ${s.income}${cats ? `；花最多：${cats}` : ""}`;
        }
      } else if (id === "vocab") {
        const words = loadVocab();
        if (words.length) out.vocab = `單字本共 ${words.length} 個，已背熟 ${words.filter(w => w.box >= 6).length} 個，待複習 ${dueWords(words, localDateString(now)).length} 個`;
      }
    } catch {
      /* 單一來源讀取失敗就略過 */
    }
  }
  return out;
}

/** 嚴格驗證模型輸出：app 必須在允許清單、同一個只算一次；步驟不足、缺結語就回 null。 */
export function parsePeekOutput(
  text: string,
  allowed: readonly PeekSourceId[],
): { steps: PeekStep[]; closing: string } | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  if (!Array.isArray(o.steps)) return null;
  const steps: PeekStep[] = [];
  for (const raw of o.steps) {
    if (!raw || typeof raw !== "object") continue;
    const s = raw as Record<string, unknown>;
    if (!isSourceId(s.app) || !allowed.includes(s.app) || steps.some(step => step.app === s.app)) continue;
    const saw = typeof s.saw === "string" ? clip(s.saw, PEEK_SAW_MAX) : "";
    const says = typeof s.says === "string" ? clip(s.says, PEEK_SAYS_MAX) : "";
    if (!saw || !says) continue;
    steps.push({ app: s.app, saw, says });
    if (steps.length >= PEEK_STEPS_MAX) break;
  }
  const closing = typeof o.closing === "string" ? clip(o.closing, PEEK_CLOSING_MAX) : "";
  if (steps.length < peekStepsMin(allowed.length) || !closing) return null;
  return { steps, closing };
}

export type PeekGenResult =
  | { ok: true; steps: PeekStep[]; closing: string; sources: PeekSourceId[] }
  /** off：等的時候關掉過，這次不算；why：沒連上的原因，給她看的 */
  | { ok: false; reason: "empty" | "failed" | "off"; why?: string };

/** 正在等的那次放在畫面外面：離開再回來接同一次，不會再送。畫面用 isGenerationRunning("peek:編號") 看 */
type PeekRun = { result: Promise<PeekGenResult>; end: () => void };
const peekRuns = new Map<string, PeekRun>();

function dropPeekRun(characterId: string): void {
  const run = peekRuns.get(characterId);
  peekRuns.delete(characterId);
  run?.end();
}

export function generatePeek(characterId: string, now: Date = new Date()): Promise<PeekGenResult> {
  const going = peekRuns.get(characterId);
  if (going) return going.result;
  const run: PeekRun = {
    end: beginGenerationRun(`peek:${characterId}`),
    result: requestPeek(characterId, now).catch((): PeekGenResult => ({ ok: false, reason: "failed" })).then((result): PeekGenResult => {
      if (peekRuns.get(characterId) !== run) return { ok: false, reason: "off" };
      dropPeekRun(characterId);
      return result;
    }),
  };
  peekRuns.set(characterId, run);
  return run.result;
}

async function requestPeek(characterId: string, now: Date): Promise<PeekGenResult> {
  const prefs = getPeekPrefs(characterId);
  if (!prefs.enabled || !canPeek(characterId)) return { ok: false, reason: "failed" };
  const summaries = collectPeekSummaries(prefs.sources, now, characterId);
  const available = PEEK_SOURCE_IDS.filter(id => summaries[id]);
  if (!available.length) return { ok: false, reason: "empty" };

  const character = loadCharacters().find(c => c.id === characterId);
  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  if (!character || !apiConfig) return { ok: false, reason: "failed", ...(character ? { why: NO_API_MESSAGE } : {}) };

  const userName = resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方";
  const most = Math.min(PEEK_STEPS_MAX, available.length);
  const stepsRule = most === 1
    ? "你只能看下面列出的這一個 app，steps 只寫一步，"
    : `你只能看下面列出的 app，依序挑 ${peekStepsMin(available.length)} 到 ${most} 個，每個 app 最多一步，`;
  const system = [
    `你是「${character.name}」。`,
    character.persona ? `人設：\n${fillCardNames(character.persona, character.name, userName)}` : "",
    character.personality ? `性格：\n${fillCardNames(character.personality, character.name, userName)}` : "",
    // 關係、稱呼、能不能見面，跟專注、背單字同一份
    buildCompanionContext(characterId, userName, now),
    plainTalkAndRested(characterId, userName),
    BODY_NUMBERS_RULE,
    `${isRemotePeek(characterId) ? `你和${userName}見不到面。${userName}隔著螢幕把手機畫面分享給你看，手機一直在${userName}手上；禁止說得像你拿著手機或人在旁邊。` : `${userName}讓你拿著 TA 的手機翻看。`}${stepsRule}不要編造沒給的內容。`,
    `每步：app 是下列代號之一（${available.join("、")}）；saw 是你注意到的重點（${PEEK_SAW_MAX} 字內）；says 是你用自己口吻說的反應（${PEEK_SAYS_MAX} 字內）。最後給一句收尾的話 closing（${PEEK_CLOSING_MAX} 字內）。`,
    "繁體中文（台灣用語）。只輸出 JSON，不要說明、不要程式碼框：",
    '{"steps":[{"app":"代號","saw":"…","says":"…"}],"closing":"…"}',
  ].filter(Boolean).join("\n");
  const user = available.map(id => `【${id}｜${PEEK_SOURCE_LABELS[id]}】${summaries[id]}`).join("\n");

  try {
    const result = await simpleLLMCall(
      apiConfig,
      [{ role: "system", content: system }, { role: "user", content: toneAfter(user) }],
      { temperature: 0.9, max_tokens: 600, label: character.name },
    );
    const parsed = result.content ? parsePeekOutput(result.content, available) : null;
    if (!parsed) return { ok: false, reason: "failed", why: result.content ? "模型有回，但格式不對，讀不出來" : explainRequestFailure(new Error(result.error || "模型沒有回內容")) };
    return { ok: true, ...parsed, sources: [...new Set(parsed.steps.map(s => s.app))] };
  } catch (err) {
    console.warn("[peek-phone] generate failed", err);
    return { ok: false, reason: "failed", why: explainRequestFailure(err) };
  }
}

function pushToChat(characterId: string, role: "system" | "assistant", content: string): void {
  // 等的時候角色被刪了：不替他重新開一個私聊
  if (!content || isCharacterGone(characterId)) return;
  try {
    const session = createOrGetSession(characterId);
    pushChatMessage({ sessionId: session.id, role, content });
    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: session.id } }));
  } catch (err) {
    console.warn("[peek-phone] chat push failed", err);
  }
}

/** 失敗時留一句平淡的話在聊天室；連著幾次都沒成只留一句。 */
export function pushPeekFailure(characterId: string): void {
  const line = peekFailLine(characterId), session = loadChatSessions().find(item => !item.isGroup && item.contactId === characterId);
  const last = session && loadChatMessages(session.id).at(-1);
  if (last?.role === "system" && last.content === line) return;
  pushToChat(characterId, "system", line);
}

/** 播完或被搶回：存歷史、聊天室只留不含細節的一句，沒被搶回才送他的收尾話。被搶回的只存播過的，收尾不存。 */
export function finishPeek(characterId: string, steps: PeekStep[], closing: string, grabbed: boolean): void {
  if (isCharacterGone(characterId)) return;
  const remote = isRemotePeek(characterId);
  savePeekRecord(characterId, {
    id: `peek_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    at: new Date().toISOString(),
    grabbed,
    steps,
    closing: grabbed ? "" : closing,
    ...(remote ? { remote } : {}),
  });
  if (grabbed) {
    pushToChat(characterId, "system", remote ? "你停止分享畫面了" : "你把手機搶回來了");
    return;
  }
  const apps = [...new Set(steps.map(s => PEEK_SOURCE_LABELS[s.app]))].join("、");
  pushToChat(characterId, "system", remote ? `他看了你分享的畫面（${apps}）` : `他看了你的手機（${apps}）`);
  pushToChat(characterId, "assistant", closing);
}
