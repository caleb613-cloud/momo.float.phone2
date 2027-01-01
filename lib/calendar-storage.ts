import { clipText } from "./clip-text";
import type { CalendarColorKey, CalendarOwnerType, CalendarScheduleItem, CalendarWeekPlan, CalendarAvailability } from "./calendar-types";
import {
  formatIsoDate,
  getOwnerStorageKey,
  getWeekDates,
  getWeekStartIso,
  getWeekdayLabel,
  isCalendarColorKey,
  isCalendarTimeRangeAllowed,
  isRealIsoDate,
  normalizeTime,
  pickScheduleColorKey,
  sanitizeScheduleEmoji,
  sortScheduleItems,
  timeToMinutes,
  CALENDAR_MEETUP_LABEL,
} from "./calendar-utils";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { loadCharacters } from "./character-storage";
import { cancelledPlanItems } from "./her-corrections";
import { formatScheduleChangeLines, loadScheduleChanges, noteScheduleChange } from "./schedule-changes";
import { isUnagreedUserPlan, isUserPromise, loadUserPlanContext, NO_USER_PLAN_CONTEXT, planTitle, USER_PLAN_NOTE, USER_PLAN_TAG, type UserPlanContext } from "./schedule-user-plan";

const STORAGE_KEY = "ai_phone_calendar_plans_v1";
const CALENDAR_CONFIG_KEY = "ai_phone_calendar_config_v1";
/** 日程有任何變動（手動、聊天、自動排、自訂 App）：開著的畫面照這個重讀 */
export const CALENDAR_UPDATED_EVENT = "calendar-updated";
registerKvMigration(STORAGE_KEY);
registerKvMigration(CALENDAR_CONFIG_KEY);

type PersistedCalendarStore = {
  plans: CalendarWeekPlan[];
};

export type CalendarConfig = {
  autoGenerateEnabled: boolean;
  theme: string;
  /** 詳情頁時間軸一頁顯示的天數（1/2/3/5/7），預設 2 */
  daysPerPage: number;
};

const DEFAULT_CALENDAR_CONFIG: CalendarConfig = {
  autoGenerateEnabled: false,
  theme: "light",
  daysPerPage: 2,
};

export const CALENDAR_DAYS_PER_PAGE_OPTIONS = [1, 2, 3, 5, 7] as const;

export function normalizeCalendarDaysPerPage(value: unknown): number {
  const num = typeof value === "number" ? Math.round(value) : NaN;
  return (CALENDAR_DAYS_PER_PAGE_OPTIONS as readonly number[]).includes(num)
    ? num
    : DEFAULT_CALENDAR_CONFIG.daysPerPage;
}

/** 舊版主題 id → 新版主題 id（v2 改版後主題全部重定義） */
const LEGACY_THEME_MAP: Record<string, string> = {
  ocean: "light",
  orange: "cream",
  honey: "cream",
  melon: "mint",
};

export const CALENDAR_THEME_IDS = ["light", "dark", "cream", "mint", "mist", "sakura"] as const;

export function normalizeCalendarTheme(theme: unknown): string {
  if (typeof theme !== "string" || !theme) return DEFAULT_CALENDAR_CONFIG.theme;
  const mapped = LEGACY_THEME_MAP[theme] ?? theme;
  return (CALENDAR_THEME_IDS as readonly string[]).includes(mapped) ? mapped : DEFAULT_CALENDAR_CONFIG.theme;
}

/** 上次解析的結果：日程累積一年有好幾 MB，內容沒變就不重複解析。內容一變（字串不同）就重新解析。 */
let parsedStore: { raw: string; store: PersistedCalendarStore } | null = null;

/** 回傳的物件是共用的，只能讀；要改、要交出去的都先複製（下面各函式都是這樣做）。 */
function loadStore(): PersistedCalendarStore {
  if (typeof window === "undefined") return { plans: [] };
  try {
    const raw = kvGet(STORAGE_KEY);
    if (!raw) return { plans: [] };
    if (parsedStore?.raw === raw) return parsedStore.store;
    const parsed = JSON.parse(raw) as Partial<PersistedCalendarStore>;
    const store = { plans: Array.isArray(parsed.plans) ? parsed.plans : [] };
    parsedStore = { raw, store };
    return store;
  } catch {
    return { plans: [] };
  }
}

function saveStore(store: PersistedCalendarStore): void {
  if (typeof window === "undefined") return;
  const raw = JSON.stringify(store);
  // 存完畫面馬上會再讀：沒動到的週沿用，只有新的那幾週重新解析，不必整份重來
  const known = new Set(parsedStore?.store.plans);
  parsedStore = { raw, store: { plans: store.plans.map(plan => known.has(plan) ? plan : JSON.parse(JSON.stringify(plan))) } };
  kvSet(STORAGE_KEY, raw);
}

export function loadCalendarConfig(): CalendarConfig {
  if (typeof window === "undefined") return { ...DEFAULT_CALENDAR_CONFIG };
  try {
    const raw = kvGet(CALENDAR_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_CALENDAR_CONFIG };
    const parsed = { ...DEFAULT_CALENDAR_CONFIG, ...JSON.parse(raw) } as CalendarConfig;
    parsed.theme = normalizeCalendarTheme(parsed.theme);
    parsed.daysPerPage = normalizeCalendarDaysPerPage(parsed.daysPerPage);
    parsed.autoGenerateEnabled = parsed.autoGenerateEnabled === true;
    return parsed;
  } catch {
    return { ...DEFAULT_CALENDAR_CONFIG };
  }
}

export function saveCalendarConfig(config: CalendarConfig): void {
  if (typeof window === "undefined") return;
  kvSet(CALENDAR_CONFIG_KEY, JSON.stringify(config));
}

/** 只有 AI 排的會把別的欄位併進標題；她自己打的「小滿|牙醫」照原樣 */
const storedTitle = (item: CalendarScheduleItem): string => item.source === "manual" ? item.title : cleanScheduleTitle(item.title);

export function loadCalendarWeekPlan(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
): CalendarWeekPlan | null {
  const store = loadStore();
  const plan = store.plans.find(
    entry => entry.ownerType === ownerType && entry.ownerId === ownerId && entry.weekStart === weekStart,
  );
  if (!plan) return null;
  return {
    ...plan,
    items: sortScheduleItems((plan.items || [])
      .filter(item => isCalendarTimeRangeAllowed(item.startTime, item.endTime))
      .map(item => ({
        ...item,
        title: storedTitle(item),
        weekday: item.weekday || getWeekdayLabel(item.date),
        colorKey: item.colorKey || pickScheduleColorKey(item.startTime),
      }))),
  };
}

export function loadOwnerCalendarPlans(
  ownerType: CalendarOwnerType,
  ownerId: string,
): CalendarWeekPlan[] {
  const store = loadStore();
  return store.plans
    .filter(entry => entry.ownerType === ownerType && entry.ownerId === ownerId)
    .map(entry => ({
      ...entry,
      items: sortScheduleItems((entry.items || [])
        .filter(item => isCalendarTimeRangeAllowed(item.startTime, item.endTime))
        .map(item => ({ ...item, title: storedTitle(item) }))),
    }))
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart));
}

export function saveCalendarWeekPlan(plan: CalendarWeekPlan, moved?: { fromWeekStart: string; itemId: string }): CalendarWeekPlan {
  const store = loadStore();
  const normalized: CalendarWeekPlan = {
    ...plan,
    updatedAt: new Date().toISOString(),
    items: sortScheduleItems(plan.items.map(item => ({
      ...item,
      weekday: item.weekday || getWeekdayLabel(item.date),
      colorKey: item.colorKey || pickScheduleColorKey(item.startTime),
    }))),
  };
  const nextPlans = store.plans.filter(
    entry => !(entry.ownerType === plan.ownerType && entry.ownerId === plan.ownerId && entry.weekStart === plan.weekStart),
  ).map(entry => moved && entry.ownerType === plan.ownerType && entry.ownerId === plan.ownerId && entry.weekStart === moved.fromWeekStart
    ? { ...entry, items: entry.items.filter(item => item.id !== moved.itemId), updatedAt: normalized.updatedAt }
    : entry);
  nextPlans.push(normalized);
  saveStore({ plans: nextPlans });
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CALENDAR_UPDATED_EVENT));
  return normalized;
}

export function replaceCalendarWeekItems(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  items: CalendarScheduleItem[],
  moved?: { fromWeekStart: string; itemId: string },
): CalendarWeekPlan {
  const existing = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
  const plan: CalendarWeekPlan = {
    id: existing?.id ?? `calendar_week_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    ownerType,
    ownerId,
    weekStart,
    items,
    updatedAt: new Date().toISOString(),
  };
  return saveCalendarWeekPlan(plan, moved);
}

/**
 * 改時間、地點時沒帶到的欄位照舊：事情沒換，忙不忙、約好的標記就不能不見（狀態、晚點回覆都看它）。
 * 地點也沒換時細節才留，免得細節還寫著舊地方。
 */
export function carryScheduleExtras(
  prev: CalendarScheduleItem | undefined,
  next: Pick<CalendarScheduleItem, "title" | "location">,
): Partial<Pick<CalendarScheduleItem, "availability" | "agreed" | "detail">> {
  if (!prev || prev.title.trim() !== next.title.trim()) return {};
  return {
    ...(prev.availability ? { availability: prev.availability } : {}),
    ...(prev.agreed ? { agreed: true } : {}),
    ...(prev.detail && prev.location.trim() === next.location.trim() ? { detail: prev.detail } : {}),
  };
}

export function upsertCalendarScheduleItem(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  item: Omit<CalendarScheduleItem, "id" | "weekday" | "colorKey" | "createdAt" | "updatedAt"> & Partial<Pick<CalendarScheduleItem, "id" | "weekday" | "colorKey" | "createdAt" | "updatedAt">>,
  /** 這一週沒有這個編號、別週有：是同一筆換週，搬過來（舊的那筆跟新的一起存，不會只做一半） */
  options?: { moveFromOtherWeek?: boolean },
): CalendarWeekPlan {
  const plan = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
  const existingItems = plan?.items ?? [];
  const now = new Date().toISOString();
  const here = item.id ? existingItems.find(entry => entry.id === item.id) : undefined;
  // 以前留下不只一筆的話只搬最近改過的那筆，其他的不動
  const from = !here && item.id && options?.moveFromOtherWeek
    ? loadOwnerCalendarPlans(ownerType, ownerId)
      .flatMap(other => other.items.filter(entry => entry.id === item.id).map(entry => ({ weekStart: other.weekStart, entry })))
      .sort((a, b) => String(b.entry.updatedAt).localeCompare(String(a.entry.updatedAt)))[0]
    : undefined;
  const prev = here ?? from?.entry;
  const normalized: CalendarScheduleItem = {
    id: item.id ?? `calendar_item_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    date: item.date,
    weekday: item.weekday || getWeekdayLabel(item.date),
    startTime: normalizeTime(item.startTime) ?? item.startTime,
    endTime: normalizeTime(item.endTime) ?? item.endTime,
    location: item.location.trim(),
    title: item.title.trim(),
    emoji: sanitizeScheduleEmoji(item.emoji),
    colorKey: item.colorKey || pickScheduleColorKey(item.startTime),
    source: item.source,
    ...(item.kind === "meetup" ? { kind: "meetup" as const } : {}),
    ...carryScheduleExtras(prev, item),
    ...(item.availability ? { availability: item.availability } : {}),
    ...(item.agreed ? { agreed: true } : {}),
    ...(item.detail?.trim() ? { detail: clipText(item.detail.trim(), 80) } : {}),
    // 改到別的時間就是重新約了；只改字的照舊算取消
    ...(prev?.cancelled && prev.date === item.date && prev.startTime === item.startTime ? { cancelled: prev.cancelled } : {}),
    createdAt: item.createdAt ?? prev?.createdAt ?? now,
    updatedAt: now,
  };
  const nextItems = existingItems.filter(entry => entry.id !== normalized.id);
  nextItems.push(normalized);
  if (ownerType === "character") noteScheduleChange(ownerId, normalized.id, prev, normalized);
  return replaceCalendarWeekItems(ownerType, ownerId, weekStart, nextItems, from && { fromWeekStart: from.weekStart, itemId: normalized.id });
}

/** 給他看日程時用的：多帶她說取消了的那幾項 */
export function planContextFor(characterId: string): UserPlanContext {
  const context = loadUserPlanContext(characterId);
  const items = loadOwnerCalendarPlans("character", characterId).flatMap(plan => plan.items).filter(item => !item.cancelled && (item.source === "manual" || item.kind === "meetup" || item.agreed));
  const cancelled = cancelledPlanItems(characterId, items);
  return cancelled.length ? { ...context, cancelled: new Set(cancelled.map(item => item.id)) } : context;
}

export function deleteCalendarScheduleItem(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  itemId: string,
): CalendarWeekPlan {
  const plan = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
  const prev = plan?.items.find(item => item.id === itemId);
  if (ownerType === "character" && prev) noteScheduleChange(ownerId, itemId, prev, null);
  return replaceCalendarWeekItems(ownerType, ownerId, weekStart, (plan?.items ?? []).filter(item => item.id !== itemId));
}

export function formatCalendarScheduleForPrompt(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  /** 正要重排的那幾天：先不給舊的 AI 條目看，免得被原樣照抄 */
  hideGenerated?: ScheduleDateScope,
): string {
  const context = ownerType === "character" ? planContextFor(ownerId) : NO_USER_PLAN_CONTEXT;
  const aside = ownerType === "character" ? asideLines(ownerId, weekStart, context) : [];
  const stored = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
  const plan = stored && hideGenerated !== undefined
    ? { ...stored, items: stored.items.filter(item => item.source === "manual" || !inScope(item.date, hideGenerated)) }
    : stored;
  if (!plan || plan.items.length === 0) {
    return ["本週暫無明確日程安排。", ...aside].join("\n");
  }

  const grouped = new Map<string, CalendarScheduleItem[]>();
  for (const item of plan.items) {
    const arr = grouped.get(item.date) || [];
    arr.push(item);
    grouped.set(item.date, arr);
  }

  const lines = getWeekDates(weekStart)
    .map(date => {
      const items = sortScheduleItems(grouped.get(date) || []);
      if (items.length === 0) {
        return `${date} ${getWeekdayLabel(date)}：暫無明確安排`;
      }
      const summary = items
        .map(item => `${item.startTime}-${item.endTime} @${item.location || "未定"} ${item.kind === "meetup" && isUserPromise(item, context) ? `【${CALENDAR_MEETUP_LABEL}】` : ""}${planTitle(item, context)}${isUnagreedUserPlan(item, context) ? USER_PLAN_TAG : ""}`)
        .join("；");
      return `${date} ${getWeekdayLabel(date)}：${summary}`;
    });
  if (plan.items.some(item => isUnagreedUserPlan(item, context))) lines.push(USER_PLAN_NOTE);
  return [...lines, ...aside].join("\n");
}

const MAX_LATER_PROMISES = 4;
const LATER_DAYS = 14;

/**
 * 接在一週日程後面、日曆本身看不出來的三件事：這週以後已經約好的、改過或取消的、約好的時間已經過了。
 * 只有看這週或之後的週才寫；看舊的週不用。
 */
export function asideLines(ownerId: string, weekStart: string, context: UserPlanContext, /** 群聊只帶今明兩天時給：之後約好的全部列，不限幾天、幾件；這裡面的已經寫過了，不再列 */ listed?: ReadonlySet<string>): string[] {
  const timeZone = normalizeTimeZone(loadCharacters().find(character => character.id === ownerId)?.timeZone) ?? getSystemTimeZone();
  const wall = zonedWallClock(new Date(), timeZone);
  const today = formatIsoDate(wall);
  if (weekStart < getWeekStartIso(wall)) return [];
  const items = loadOwnerCalendarPlans("character", ownerId).flatMap(plan => plan.items);
  const promised = items.filter(item => (item.kind === "meetup" || item.agreed) && isUserPromise(item, context));
  const weekEnd = getWeekDates(weekStart)[6];
  const last = formatIsoDate(new Date(wall.getFullYear(), wall.getMonth(), wall.getDate() + LATER_DAYS));
  const after = promised.filter(item => item.date > weekEnd && (listed ? !listed.has(item.id) : item.date <= last)), off = (item: CalendarScheduleItem) => Boolean(item.cancelled || context.cancelled?.has(item.id));
  const most = listed ? Infinity : MAX_LATER_PROMISES;
  const later = after.filter(item => !off(item)).slice(0, most), dropped = after.filter(off).slice(0, most);
  const lineOf = (list: CalendarScheduleItem[]) => list.map(item => `${item.date} ${getWeekdayLabel(item.date)} ${item.startTime}-${item.endTime} @${item.location || "未定"} ${planTitle(item, context)}`).join("；");
  const nowClock = `${String(wall.getHours()).padStart(2, "0")}:${String(wall.getMinutes()).padStart(2, "0")}`;
  const over = promised.some(item => !item.cancelled && item.date >= weekStart && item.date <= weekEnd
    && (item.date < today || (item.date === today && item.endTime <= nowClock)));
  return [
    ...(later.length ? [`之後已經約好的：${lineOf(later)}`] : []),
    ...(dropped.length ? [`之後約過、已經取消的：${lineOf(dropped)}`] : []),
    ...formatScheduleChangeLines(loadScheduleChanges(ownerId, today, items), (title, id) => planTitle({ id, title }, context)),
    ...(over ? ["約好的時間已經過了的：有沒有真的做，看聊天和線下紀錄；沒提過就禁止說成已經一起做過，可以問對方。"] : []),
  ];
}

const AVAILABILITY_PROMPT: Record<string, string> = { free: "空閒", busy: "忙碌，抽空看手機", dnd: "繁忙，沒辦法看手機" };

export function formatCalendarScheduleItemForPrompt(item: Pick<CalendarScheduleItem, "startTime" | "endTime" | "location" | "title"> & Partial<Pick<CalendarScheduleItem, "id" | "availability" | "detail" | "source" | "kind" | "agreed">>, context: UserPlanContext = NO_USER_PLAN_CONTEXT): string {
  const extra = [item.detail?.trim(), item.availability ? AVAILABILITY_PROMPT[item.availability] : ""].filter(Boolean).join("；");
  return `${item.startTime}-${item.endTime} @${item.location || "未定"} ${planTitle(item, context)}${isUnagreedUserPlan(item, context) ? USER_PLAN_TAG : ""}${extra ? `（${extra}）` : ""}`;
}

/** 把某時區的牆上時間轉成本機 Date（年月日時分相同），讓既有以本機時間計算的函式照那個時區算 */
export function zonedWallClock(date: Date, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
  return new Date(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
}

export function getCurrentCalendarScheduleForPrompt(
  ownerType: CalendarOwnerType,
  ownerId: string,
  now = new Date(),
  /** 角色設了自己的時區時，照他那邊的日期和鐘點判斷「現在進行中」（沒給就用裝置時區） */
  timeZone?: string | null,
): string {
  const tz = normalizeTimeZone(timeZone);
  if (tz) now = zonedWallClock(now, tz);
  const date = formatIsoDate(now);
  const weekStart = getWeekStartIso(now);
  const currentMinute = now.getHours() * 60 + now.getMinutes();
  const plan = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
  if (!plan) return "無";

  const activeItems = sortScheduleItems(plan.items).filter(item => {
    if (item.date !== date || item.cancelled) return false;
    const start = timeToMinutes(item.startTime);
    const end = timeToMinutes(item.endTime);
    if (Number.isNaN(start) || Number.isNaN(end)) return false;
    return start <= currentMinute && currentMinute < end;
  });

  if (activeItems.length === 0) return "無";
  const context = ownerType === "character" ? planContextFor(ownerId) : NO_USER_PLAN_CONTEXT;
  return activeItems.map(item => formatCalendarScheduleItemForPrompt(item, context)).join("；");
}

/** 要處理哪幾天：沒給＝整週，單一日期，或好幾天 */
export type ScheduleDateScope = string | readonly string[] | undefined;

function inScope(date: string, scope: ScheduleDateScope): boolean {
  if (scope === undefined) return true;
  return typeof scope === "string" ? date === scope : scope.includes(date);
}

/**
 * 以前模型在 emoji 那段填了文字（例如「某某|去開會」）時會整段併進標題：顯示時拿掉分隔線前面那小段。
 */
export function cleanScheduleTitle(title: string): string {
  if (!title.includes("|")) return title;
  const parts = title.split("|").map(part => part.trim()).filter(Boolean);
  if (parts.length > 1 && Array.from(parts[0]).length <= 4) parts.shift();
  return parts.join("，") || title.replace(/\|/g, "").trim();
}

export function buildCalendarScheduleMarker(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  hideGenerated?: ScheduleDateScope,
): string {
  const ownerLabel = ownerType === "user" ? "使用者" : "角色";
  return [
    `當前檢視周起始日期：${weekStart}`,
    `${ownerLabel}本週日程：`,
    formatCalendarScheduleForPrompt(ownerType, ownerId, weekStart, hideGenerated),
  ].join("\n");
}

/** 寫日記用：只帶昨天和今天；這週之後的日子只留約好的。取消、改期、下週以後約好的照舊 */
export function buildDiarySchedule(characterId: string, now: Date, timeZone: string): string {
  const wall = zonedWallClock(now, timeZone), day = (offset: number) => new Date(wall.getFullYear(), wall.getMonth(), wall.getDate() + offset);
  const today = formatIsoDate(day(0)), yesterday = formatIsoDate(day(-1)), week = getWeekStartIso(day(0)), before = getWeekStartIso(day(-1));
  const lines = formatCalendarScheduleForPrompt("character", characterId, week).split("\n").flatMap(line => {
    const date = /^(\d{4}-\d{2}-\d{2}) /.exec(line)?.[1];
    if (!date || date === today || date === yesterday) return [line];
    if (date < today) return [];
    const at = line.indexOf("：") + 1, agreed = line.slice(at).split("；").filter(part => part.includes(`【${CALENDAR_MEETUP_LABEL}】`));
    return agreed.length ? [`${line.slice(0, at)}${agreed.join("；")}`] : [];
  });
  const last = before === week ? [] : formatCalendarScheduleForPrompt("character", characterId, before).split("\n").filter(line => line.startsWith(`${yesterday} `));
  return ["你昨天和今天的日程：", ...last, ...lines].join("\n");
}

export function normalizeGeneratedScheduleItems(
  rawItems: Array<{
    date: string;
    startTime: string;
    endTime: string;
    location: string;
    title: string;
    emoji?: string;
    colorKey?: CalendarColorKey;
    kind?: "meetup";
    agreed?: boolean;
    availability?: CalendarAvailability;
    detail?: string;
  }>,
): CalendarScheduleItem[] {
  const now = new Date().toISOString();
  return sortScheduleItems(
    rawItems
      .map(item => ({
        id: `calendar_item_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        date: item.date,
        weekday: getWeekdayLabel(item.date),
        startTime: normalizeTime(item.startTime) || item.startTime,
        endTime: normalizeTime(item.endTime) || item.endTime,
        location: item.location.trim(),
        title: item.title.trim(),
        emoji: sanitizeScheduleEmoji(item.emoji),
        colorKey: isCalendarColorKey(item.colorKey) ? item.colorKey : pickScheduleColorKey(item.startTime),
        source: "generated" as const,
        ...(item.kind === "meetup" ? { kind: "meetup" as const } : {}),
        ...(item.agreed ? { agreed: true } : {}),
        ...(item.availability ? { availability: item.availability } : {}),
        ...(item.detail?.trim() ? { detail: clipText(item.detail.trim(), 80) } : {}),
        createdAt: now,
        updatedAt: now,
      }))
      .filter(item => isCalendarTimeRangeAllowed(item.startTime, item.endTime)),
  );
}

/** 被手動行程切剩不到這麼久的零碎時段就不留 */
const MIN_LEFTOVER_MINUTES = 10;
const toClock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** 生成的行程避開手動的：重疊的那段讓給手動的，前後剩下的時間照留（中間被切開就分成兩段）；剛好接著不算重疊。 */
export function yieldToManualItems(generated: CalendarScheduleItem[], manual: readonly CalendarScheduleItem[]): CalendarScheduleItem[] {
  return generated.flatMap(item => {
    const start = timeToMinutes(item.startTime), end = timeToMinutes(item.endTime);
    const busy = manual.filter(other => other.date === item.date && timeToMinutes(other.startTime) < end && start < timeToMinutes(other.endTime));
    if (!busy.length) return [item];
    let free: Array<[number, number]> = [[start, end]];
    for (const other of busy) {
      const from = timeToMinutes(other.startTime), to = timeToMinutes(other.endTime);
      free = free.flatMap(([a, b]) => (to <= a || b <= from ? [[a, b]] : [[a, from], [to, b]]) as Array<[number, number]>);
    }
    return free.filter(([a, b]) => b - a >= MIN_LEFTOVER_MINUTES)
      .map(([a, b], i) => ({ ...item, id: i ? `${item.id}_${i + 1}` : item.id, startTime: toClock(a), endTime: toClock(b) }));
  });
}

export function cloneWeekPlanWithManualEdits(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  generatedItems: CalendarScheduleItem[],
  scope?: ScheduleDateScope,
): CalendarWeekPlan {
  const existing = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
  const existingItems = existing?.items ?? [];
  // 只換其中幾天時：其他日期的條目原樣保留，只有那幾天的手動條目參與去重
  const manualItems = existingItems.filter(item => item.source === "manual" && inScope(item.date, scope));
  // 手動的原樣留著（ID、地點、來源）；生成的同一件事（同一天、同名、時間重疊）略過，不能取代手動的
  const sameTitle = (a: string, b: string) => a.replace(/\s+/g, "") === b.replace(/\s+/g, "");
  const repeatsManual = (entry: CalendarScheduleItem) => manualItems.some(item =>
    entry.date === item.date && sameTitle(entry.title, item.title)
    && (entry.startTime === item.startTime || (entry.startTime < item.endTime && item.startTime < entry.endTime)));
  // 標題不同但時間撞到的，那段時間以手動的為準：同一個人不會同時在兩個地方
  // 她說取消了的約定留著，不占時段；重排又寫出同一件就略過
  const held = existingItems.filter(item => item.source !== "manual" && item.cancelled && inScope(item.date, scope));
  const repeatsHeld = (entry: CalendarScheduleItem) => held.some(item => item.id === entry.id || (item.date === entry.date && sameTitle(item.title, entry.title)));
  const nextItems = yieldToManualItems(generatedItems.filter(item => item.source !== "manual" && inScope(item.date, scope) && !repeatsManual(item) && !repeatsHeld(item)), manualItems);
  nextItems.push(...held, ...existingItems.filter(item => !inScope(item.date, scope)), ...manualItems);
  return replaceCalendarWeekItems(ownerType, ownerId, weekStart, nextItems);
}

export function validateScheduleDraft(item: {
  date: string;
  startTime: string;
  endTime: string;
  location: string;
  title: string;
}): string | null {
  const start = normalizeTime(item.startTime);
  const end = normalizeTime(item.endTime);
  if (!item.date || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) return "請選擇日期";
  if (!isRealIsoDate(item.date)) return "沒有這一天，請重新選日期";
  if (!start || !end) return "請輸入正確的時間格式";
  if (start >= end) return "結束時間需要晚於開始時間";
  if (!item.title.trim()) return "請輸入事項";
  return null;
}

export function getCalendarOwnerLabel(ownerType: CalendarOwnerType, ownerName: string): string {
  return ownerType === "user" ? `${ownerName}的日程` : `${ownerName}的日程`;
}

export function getCalendarOwnerKey(ownerType: CalendarOwnerType, ownerId: string): string {
  return getOwnerStorageKey(ownerType, ownerId);
}
