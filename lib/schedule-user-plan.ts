// lib/schedule-user-plan.ts — 日程裡「跟使用者一起做的事」是不是真的約好的。
// 角色的日程由模型排：沒約過的只能算他自己的打算，不能被私聊、此刻、日記當成已經約好或一起做過的事實。
// 只看標記與字面，不改存好的日程；舊條目（沒有標記）讀的時候一樣判斷。
import type { CalendarScheduleItem } from "./calendar-types";
import { resolveUserIdentity } from "./settings-storage";
import { loadCharacters } from "./character-storage";
import { formerNamesOf } from "./former-names";
import { meetingInviteAllowed } from "./world-setting-priority";

/** 判斷一條日程是不是跟使用者的約定要看的東西 */
export type UserPlanContext = {
  /** 使用者的名字（含只叫後兩個字） */
  names: readonly string[];
  /** 只有一個字的名字：「月」這種字到處都是，要像在叫人才算（見 namesUser） */
  short?: readonly string[];
  /** 其他角色的名字：寫著跟他們的事、又沒提到使用者，就不是跟使用者約的 */
  others: readonly string[];
  /** 世界觀能不能實際見面；跨世界時【見面約定】不成立 */
  canMeet: boolean;
  /** 她說取消了、日曆上還在的那幾項（見 her-corrections） */
  cancelled?: ReadonlySet<string>;
};
/** 她說取消了的那項：留在日曆上，送給他看時寫明 */
export const CANCELLED_PLAN_TAG = "【已經說取消了，禁止再催或當成要去】";
export const NO_USER_PLAN_CONTEXT: UserPlanContext = { names: [], others: [], canMeet: true };

/** 模型排日程時，聊天裡真的約好的線上活動在事項開頭加這個（見面用原本的【見面約定】） */
export const CALENDAR_AGREED_LABEL = "約好";
export const USER_PLAN_TAG = "【只是他的打算，沒約好】";

export function loadUserPlanContext(characterId: string): UserPlanContext {
  const names = scheduleUserNames(characterId);
  let others: string[] = [];
  try {
    others = loadCharacters().filter(character => character.id !== characterId).map(character => character.name?.trim() ?? "").filter(name => name.length >= 2 && !names.includes(name));
  } catch { /* 讀不到就只看使用者的名字 */ }
  const short = scheduleUserNames(characterId, 1);
  return { names, ...(short.length ? { short } : {}), others, canMeet: meetingInviteAllowed(characterId) };
}

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 一個字的名字後面接這些是別的詞：月底、雨天、花店、安全 */
const NOT_A_NAME = "(?![底初亮台餅報曆薪份光天衣傘水山地景園店市茶期座空全排靜心])";
const WITH = "跟|和|與|陪|約|找|帶";
/** 有沒有寫到使用者 */
export function namesUser(text: string | undefined, { names, short = [] }: Pick<UserPlanContext, "names" | "short">): boolean {
  if (!text) return false;
  return names.some(name => text.includes(name)) || short.some(name => new RegExp(`(?:${WITH}|給|幫|替|接|送|見|等|對|向|問)\\s*${escapeRe(name)}${NOT_A_NAME}|(?:^|[\\s，。、；！？「])${escapeRe(name)}(?:一起|也|來|說|的)`).test(text));
}
/** 「這個月的、早安的」不是在說她 */
const NOT_BEFORE_NAME = "(?<![個本下上每這那當數半滿幾\\d一二兩三四五六七八九十早午晚平])";
/** 可能寫到使用者的也算：幾個角色共用的提示寧可少寫，不能把她的私事給別人看 */
export function mayNameUser(text: string | undefined, who: Pick<UserPlanContext, "names" | "short">): boolean {
  if (!text) return false;
  return namesUser(text, who) || (who.short ?? []).some(name => new RegExp(`(?:^|[\\s，。、；：:！？「（(])${escapeRe(name)}${NOT_A_NAME}|${NOT_BEFORE_NAME}${escapeRe(name)}的`).test(text));
}

/** 角色日程裡會用來稱呼使用者的名字 */
function scheduleUserNames(characterId: string, length?: 1): string[] {
  const names = new Set<string>(["使用者"]);
  try {
    for (const app of ["calendar", "chat"] as const) {
      const identity = resolveUserIdentity(characterId, app);
      const name = identity?.name?.trim();
      if (!identity || !name) continue;
      // 改名前排的行程寫的是以前的名字；現在有角色叫那個名字的不算
      const taken = new Set(loadCharacters().map(character => character.name?.trim()));
      for (const item of [name, ...formerNamesOf("users", identity.id).filter(old => !taken.has(old))]) {
        names.add(item);
        // 三個字的名字常只叫後兩個字
        if (/^[\u4e00-\u9fff]{3}$/.test(item)) names.add(item.slice(1));
      }
    }
  } catch { /* 讀不到身份就只認通用稱呼 */ }
  return [...names].filter(name => length ? name.length === length : name.length >= 2);
}

/** 答應邀約時存的標題是「和你出門」（從他的角度寫）；給模型看要換成她的名字，不然「你」會被當成他自己 */
export function planTitle(item: { id?: string; title: string; cancelled?: unknown }, context: UserPlanContext): string {
  return `${bareTitle(item, context)}${item.cancelled || (item.id && context.cancelled?.has(item.id)) ? CANCELLED_PLAN_TAG : ""}`;
}
function bareTitle(item: { id?: string; title: string }, context: UserPlanContext): string {
  if (!item.id?.startsWith("calendar_item_invite_")) return item.title;
  const name = context.names.find(entry => entry !== "使用者") ?? "使用者";
  return item.title.replace(/^和你/, `和${name}`).replace(/^線上相約$/, `和${name}線上相約`);
}

/** 需要使用者一起參與的寫法（跟她打遊戲、和她通話）；「買東西給她」「傳訊息給她」不算。 */
export function mentionsJointActivity(text: string, names: readonly string[]): boolean {
  if (names.length === 0) return false;
  const who = `(?:${names.map(escapeRe).join("|")})`;
  return new RegExp(`(?:跟|和|與|陪|約|找|帶)\\s*${who}|${who}.{0,6}(?:一起|連線|通話|視訊|見面|碰面|約會)`).test(text);
}

const jointWithUser = (text: string, { names, short = [] }: UserPlanContext): boolean =>
  mentionsJointActivity(text, names) || short.some(name => new RegExp(`(?:${WITH})\\s*${escapeRe(name)}${NOT_A_NAME}`).test(text));

/** 標題裡每次提到她都只是替她買、幫她拿：不是一起去 */
const onlyForHer = (title: string, context: UserPlanContext): boolean => {
  const all = [...context.names, ...(context.short ?? [])];
  const rest = title.replace(new RegExp(`(?:替|幫|給|為)\\s*(?:${all.map(escapeRe).join("|")})`, "g"), "");
  return rest !== title && !namesUser(rest, context);
};

type PlanItem = Pick<CalendarScheduleItem, "title"> & Partial<Pick<CalendarScheduleItem, "detail" | "source" | "kind" | "agreed">>;

/** 沒寫名字、但明顯是跟別人的事 */
const OTHER_PEOPLE_RE = /舊友|老友|朋友們|同事|同僚|副手|副官|下屬|部下|隊友|上司|長官|客戶|學生們/;

/**
 * 是不是真的跟使用者約好的。手動新增的一律算；AI 排的要有約好標記，而且：
 * 跨世界的【見面約定】不成立；寫著跟別人的事、又沒提到使用者的是標錯。判斷不了就相信標記。
 */
export function isUserPromise(item: PlanItem, context: UserPlanContext): boolean {
  if (item.source !== "generated") return true;
  if (item.kind !== "meetup" && !item.agreed) return false;
  if (item.kind === "meetup" && !context.canMeet) return false;
  const text = `${item.title} ${item.detail ?? ""}`;
  const withOthers = OTHER_PEOPLE_RE.test(text) || context.others.some(name => text.includes(name));
  // 細節裡只是順便提到她（替她買便當）不算一起；標題寫著跟別人去、順便替她買的也不算
  if ((namesUser(item.title, context) && !(withOthers && onlyForHer(item.title, context))) || jointWithUser(item.detail ?? "", context)) return true;
  return !withOthers;
}

/** AI 排的、要使用者一起參與、卻沒真的約好的條目（標錯的約定也算）。 */
export function isUnagreedUserPlan(item: PlanItem, context: UserPlanContext): boolean {
  if (isUserPromise(item, context)) return false;
  return jointWithUser(item.title, context) || jointWithUser(item.detail ?? "", context);
}

/** 剛排好的日程：標錯的約定拿掉標記，行程本身留著當日常。 */
export function dropFalsePromises(items: readonly CalendarScheduleItem[], context: UserPlanContext): CalendarScheduleItem[] {
  return items.map(item => {
    if ((item.kind !== "meetup" && !item.agreed) || isUserPromise(item, context)) return item;
    const { kind: _kind, agreed: _agreed, ...rest } = item;
    return rest;
  });
}

export const USER_PLAN_NOTE = `標${USER_PLAN_TAG}的事還沒跟使用者約：不能說成已經約好、對方答應了，或一起做過；想做就先問對方。`;
