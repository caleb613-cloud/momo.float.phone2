// lib/schedule-relations.ts — 排日程時看一眼「有關係的人」已經排了什麼，讓一起做的事時間地點對得上。
// 只讀本機已排好的日程，不呼叫模型；不同世界的角色不帶，別人跟使用者的約定與細節（可能是私事）也不帶。
import { carryScheduleExtras, deleteCalendarScheduleItem, loadCalendarWeekPlan, upsertCalendarScheduleItem } from "./calendar-storage";
import type { CalendarScheduleItem } from "./calendar-types";
import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";
import { areCharactersInSameWorld, getCharacterWorldGroup } from "./character-world-storage";
import { loadChatSessions } from "./chat-storage";
import { getWeekStartIso, parseIsoDate } from "./calendar-utils";
import { isUserPromise, loadUserPlanContext, namesUser, planTitle } from "./schedule-user-plan";

const MAX_PEOPLE = 5;
const MAX_SHARED_LINES = 24;
const MAX_OTHER_LINES = 24;

const mentions = (text: string | undefined, name: string): boolean => name.length >= 2 && !!text && text.includes(name);
const escapeName = (name: string): string => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 明確寫一起做的事才算同行：「和他吃飯」「一起」「約好」。只提到名字、替他準備、瞞著他的都不算。 */
export function isTogetherItem(text: string, name: string): boolean {
  if (!mentions(text, name)) return false;
  const who = escapeName(name);
  if (new RegExp(`(?:瞞|背|避開|躲|不讓|別讓|不想讓|不告訴|沒告訴|別告訴)[^，。；！？]{0,4}${who}`).test(text)) return false;
  // 「不跟他吃飯」「沒空陪他」：寫明沒有一起
  if (new RegExp(`(?:不|沒|別|無法)[^，。；！？]{0,3}(?:和|跟|與|陪|約|找)[^，。；！？]{0,6}${who}`).test(text)) return false;
  if (new RegExp(`(?:和|跟|與|陪|約|找)[^，。；！？]{0,6}${who}(?!的(?:禮物|生日|驚喜|事|資料|報告|信|東西)|有關|無關)`).test(text)) return true;
  return new RegExp(`${who}[^，。；！？]{0,8}(?:一起|一同|同行|約好|約了|相約|碰面|會合)|(?:一起|一同|同行|約好|約了|相約|碰面|會合)[^，。；！？]{0,8}${who}`).test(text);
}

const itemText = (item: CalendarScheduleItem): string => `${item.title} ${item.location} ${item.detail ?? ""}`;
const profileText = (c: Character): string => `${c.persona ?? ""}\n${c.personality ?? ""}`;

/** 有關係的人：同一個世界，而且設了關係、人設提到對方、日程提到對方，或在同一個群組裡。 */
export function findScheduleRelatedCharacters(characterId: string, weekStart: string): Character[] {
  const characters = loadCharacters();
  const self = characters.find(c => c.id === characterId);
  const selfName = self?.name?.trim() ?? "";
  if (!self || !selfName) return [];
  const relations = getCharacterWorldGroup(characterId)?.relations ?? [];
  const linked = new Set(relations
    .filter(r => r.fromCharacterId === characterId || r.toCharacterId === characterId)
    .map(r => (r.fromCharacterId === characterId ? r.toCharacterId : r.fromCharacterId)));
  const groupMates = new Set(loadChatSessions()
    .filter(s => s.isGroup && (s.participantIds ?? []).includes(characterId))
    .flatMap(s => s.participantIds ?? []));
  const selfItems = loadCalendarWeekPlan("character", characterId, weekStart)?.items ?? [];

  return characters
    .filter(other => other.id !== characterId && !!other.name?.trim() && areCharactersInSameWorld(characterId, other.id))
    .map(other => {
      const name = other.name.trim();
      const otherItems = loadCalendarWeekPlan("character", other.id, weekStart)?.items ?? [];
      const score =
        (linked.has(other.id) ? 8 : 0) +
        (otherItems.some(item => mentions(itemText(item), selfName)) || selfItems.some(item => mentions(itemText(item), name)) ? 4 : 0) +
        (mentions(profileText(self), name) || mentions(profileText(other), selfName) ? 2 : 0) +
        (groupMates.has(other.id) ? 1 : 0);
      return { other, score };
    })
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_PEOPLE)
    .map(entry => entry.other);
}

const weekOf = (date: string): string => getWeekStartIso(parseIsoDate(date));

/**
 * 兩個人一起的事（日程兩邊都有、都寫明跟對方一起、同一天同時間開始）：一邊改了時間地點或取消，另一邊跟著改。
 * next＝null 是取消。跟使用者約好的不算（那是他跟她兩個人的事）。回傳跟著改的人名。
 */
export function syncSharedSchedule(characterId: string, prev: CalendarScheduleItem, next: Pick<CalendarScheduleItem, "date" | "startTime" | "endTime" | "location"> | null): string[] {
  if (next && next.date === prev.date && next.startTime === prev.startTime && next.endTime === prev.endTime && next.location === prev.location) return [];
  const characters = loadCharacters();
  const selfName = characters.find(c => c.id === characterId)?.name?.trim() ?? "";
  if (!selfName || prev.kind === "meetup" || prev.agreed) return [];
  // 同名的人分不出寫的是哪一位：不跟著改
  const alone = (name: string) => characters.filter(c => c.name?.trim() === name && (c.id === characterId || areCharactersInSameWorld(characterId, c.id))).length === 1;
  if (!alone(selfName)) return [];
  const changed: string[] = [];
  for (const other of characters) {
    const name = other.name?.trim() ?? "";
    if (other.id === characterId || !isTogetherItem(itemText(prev), name) || !areCharactersInSameWorld(characterId, other.id) || !alone(name)) continue;
    const week = weekOf(prev.date);
    const twin = (loadCalendarWeekPlan("character", other.id, week)?.items ?? []).find(item =>
      item.date === prev.date && item.startTime === prev.startTime && item.kind !== "meetup" && !item.agreed && isTogetherItem(itemText(item), selfName));
    if (!twin) continue;
    if (!next) {
      deleteCalendarScheduleItem("character", other.id, week, twin.id);
    } else {
      const nextWeek = weekOf(next.date);
      if (nextWeek !== week) deleteCalendarScheduleItem("character", other.id, week, twin.id);
      upsertCalendarScheduleItem("character", other.id, nextWeek, {
        ...twin,
        weekday: undefined,
        date: next.date,
        startTime: next.startTime,
        endTime: next.endTime,
        location: next.location,
        detail: undefined,
        ...carryScheduleExtras(twin, { title: twin.title, location: next.location }),
      });
    }
    changed.push(name);
  }
  return changed;
}

const PRIVATE_PLAN = "有私人安排";

/**
 * 群聊共用的「誰現在在做什麼」只寫在場的人本來就看得到的：跟使用者約的事不寫是什麼、跟誰、在哪，細節也不寫。
 * 完整的那句只放在他自己的區塊。
 */
export function toGroupVisibleItem(item: CalendarScheduleItem, characterId: string, userName?: string): CalendarScheduleItem {
  const context = loadUserPlanContext(characterId);
  const extra = userName?.trim() ?? "";
  const who = { names: [...context.names, ...(extra.length > 1 ? [extra] : [])], short: [...(context.short ?? []), ...(extra.length === 1 ? [extra] : [])] };
  const withUser = ((item.kind === "meetup" || item.agreed) && isUserPromise(item, context)) || namesUser(`${planTitle(item, context)} ${item.location} ${item.detail ?? ""}`, who);
  const { detail: _detail, ...rest } = item;
  return withUser ? { ...rest, title: PRIVATE_PLAN, location: "", kind: undefined, agreed: undefined } : rest;
}

/** 給提示詞用的幾行；沒有可以對的就回空陣列。 */
export function buildRelatedScheduleLines(characterId: string, weekStart: string, dates: readonly string[], userName?: string): string[] {
  const selfName = loadCharacters().find(c => c.id === characterId)?.name?.trim() ?? "";
  if (!selfName) return [];
  // 跟使用者有關的都不帶：她的全名、只叫後兩個字，還有標題沒寫名字但標了約好的
  const mine = loadUserPlanContext(characterId), extra = userName?.trim() ?? "";
  const wanted = new Set(dates);
  const shared: string[] = [];
  const others: string[] = [];
  for (const person of findScheduleRelatedCharacters(characterId, weekStart)) {
    // 每個人叫她的名字可能不一樣：那個人那邊的叫法也要認
    const theirs = loadUserPlanContext(person.id);
    const who = { names: [...mine.names, ...theirs.names, ...(extra.length > 1 ? [extra] : [])], short: [...(mine.short ?? []), ...(theirs.short ?? []), ...(extra.length === 1 ? [extra] : [])] };
    const items = (loadCalendarWeekPlan("character", person.id, weekStart)?.items ?? [])
      .filter(item => wanted.has(item.date) && !item.cancelled && item.kind !== "meetup" && !item.agreed && !namesUser(`${item.title} ${item.location}`, who));
    for (const item of items) {
      const when = `${item.date} ${item.startTime}-${item.endTime} ${person.name.trim()}`;
      if (isTogetherItem(itemText(item), selfName)) shared.push(`${when}：${item.title.slice(0, 40)}${item.location ? ` @${item.location.slice(0, 20)}` : ""}`);
      // 別人自己的事只給時段：做什麼、在哪裡、為了誰都不寫（可能是瞞著他的）
      else if (item.availability !== "free") others.push(`${when}：忙`);
    }
  }
  if (shared.length === 0 && others.length === 0) return [];
  return [
    ...(shared.length > 0
      ? [`別人已經排好、有${selfName}一起的事：`, ...shared.sort().slice(0, MAX_SHARED_LINES), `這些事也要出現在${selfName}的日程裡：日期、開始時間和地點照上面寫，內容換成${selfName}的角度。跟${selfName}已經固定的行程撞到時，保留固定的那件，這件不排。`]
      : []),
    ...(others.length > 0
      ? ["他認識的人那幾天忙碌的時段（只用來避開，他不知道對方在忙什麼，禁止猜或寫出來）：", ...others.sort().slice(0, MAX_OTHER_LINES), "要跟這些人見面或共事時，挑對方有空的時間。"]
      : []),
  ];
}
