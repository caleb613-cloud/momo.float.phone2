// lib/said-wake-text.ts — 他這句是不是在說「晚點會來找她」。只看字面，不呼叫模型；拿不準的一律當作不是。純函式。
import { halfWidthDigits } from "./number-draft";
import { readSpokenTime } from "./spoken-time";

/** 他說的時間。after＝過多久；clock＝幾點（bare：沒說上午下午）；part＝哪一段；work＝下班、下課；free＝忙完、晚點，沒說清楚 */
export type SaidWhen =
  | { kind: "after"; minutes: number }
  | { kind: "clock"; time: string; day?: 1 | 2; bare?: true }
  | { kind: "part"; time: string; day?: 1 | 2 }
  | { kind: "work" }
  | { kind: "free"; soon?: true };
export type SaidWake = { quote: string; when: SaidWhen };

const YOU = "[你妳您]";
/** 晚點、待會這類：本身就在說「之後」 */
const LATER = "晚[點点]兒?|晚一?[點点]兒?|晚些|稍[後后晚]|待[會会]兒?|等[會会]兒?|一[會会]兒?|回[頭头]|[過过]一[會会]兒?";
/** 等一下、等等：也常拿來叫停，只認跟後面連在一起說的 */
const SOON = "等一下|等等|等下";
/** 做完一件事 */
const DONE = "(?:[^，,\\s]{0,6}完|[弄辦办忙整]好)(?:事|工|[會会]|澡|[飯饭]|手|課|班)?(?:了|之?[後后])?|不忙了?|[結结]束(?:了|之?[後后])?|[^，,\\s]{0,4}(?:下班|下[課课]|放[學学]|到家|回家|回去|到了|散[會会]|收工|睡醒|醒[來来]|起床)(?:了|之?[後后])?";
const NUM = "\\d+|[一二兩两三四五六七八九十]{1,3}";
const SPAN = `(?:(?:${NUM})\\s*[個个]?\\s*(?:分[鐘钟]|小[時时]|[鐘钟][頭头])(?:半)?|(?:${NUM})\\s*[個个]半\\s*(?:小[時时]|[鐘钟][頭头])|半\\s*[個个]?\\s*(?:小[時时]|[鐘钟][頭头]))`;
const CLOCK = `(?:\\d{1,2}[:：]\\d{2}|(?:${NUM})\\s*[點点](?:半|整|\\d{1,2}分?)?)`;
const DAY = "明天|明[早晚]|[後后]天|今晚|中午|下午|傍晚|晚上|睡前";
/** 沒說清楚是哪天、多久以後：不算 */
const VAGUE = /改天|下次|以[後后]|哪天|有[機机][會会]|[過过][幾几]天|下[週周]|大[後后]天|[週周][一二三四五六日末]|星期|[禮礼]拜|下個月|[總总]有一天/;
const UNSURE = /可能|也[許许]|或[許许]|看看|看情[況况]|[說说]不定|搞不好|不一定|不[確确]定|如果|要是|假如|[應应][該该]|[盡尽]量|再看|未必|有空|想(?!一下|想)|希望|喜[歡欢]|[開开]心/;
/** 是別人要來找，或在講別人說過的 */
const OTHERS = /[他她它]|同事|客[戶户]|老[闆板]|主管|朋友|客服|快[遞递]|外送|房[東东]|[醫医]生|老[師师]|店家|[對对]方|大家|有人|那[個个]人|媽|爸|哥|姊|姐|弟|妹|叫|[讓让]|[說说][過过要會会]|[說说]他|(?<![跟和陪給给])[你妳您][^，,]{0,3}[說说]|誰|谁/;
const PAST = /昨|[剛刚][剛刚才]|上次|那天|[當当][時时]|以前|每次|[總总]是|平常|本[來来]|原本|之前/;
const NOT = /不|[沒没]|[別别]|[無无]法|[懶懒]得|[難难]/;
/** 有「不」但不是在否定的 */
const FINE = /不好意思|不忙|不累|不然|差不多|不久|[沒没]事|不塞[車车]|不[過过]|受不了|不[會会]太久|不用等|[沒没]人/g;
const ASK = /[嗎吗]|要不要|好不好|可不可以|能不能|[會会]不[會会]|是不是|什[麼么]|啥|[幾几][點点]|呢$/;
const TAG_ASK = /^(?:好[嗎吗]|好不好|可以[嗎吗]|行[嗎吗]|如何|怎[麼么][樣样])/;

const TALK = "聊聊|聊天|聊|[說说]話|[說说][說说]話|[講讲][電电][話话]|[說说]|[講讲]|[報报][備备]";
/** 後面接這些就不是訊息：當面、東西、別的事 */
const NOT_TALK = "(?!\\s*(?:的|了|[過过]|吃|喝|拿|借|玩|出[門门去]|看|逛|算[帳账]|碰面|[見见]面|[練练]|打球|家|房|那|一起|[買买]|睡|收|付))";
const FIND = new RegExp([
  `(?:找|密|敲)\\s*${YOU}${NOT_TALK}`,
  `回\\s*${YOU}${NOT_TALK}`,
  `(?:[聯联][絡络系]|[傳传](?:[訊讯]息|[訊讯])?[給给]|打(?:[電电][話话])?[給给])\\s*${YOU}${NOT_TALK}`,
  `(?:跟|和|陪)\\s*${YOU}\\s*(?:再)?(?:好好)?(?:${TALK})${NOT_TALK}`,
  `陪\\s*${YOU}(?=\\s*(?:$|[~～啊喔哦啦呀囉]))`,
  `(?:再|[繼继][續续]|接著|接着|${LATER}|${SOON})\\s*聊(?!了|[過过]|的|天室)`,
].join("|"), "u");
/** 人要過去：不是傳訊息 */
const GO_THERE = new RegExp(`(?:去|[過过]去|[過过][來来]|到|出[門门]|上[樓楼]|下[樓楼])[^，,]{0,4}找\\s*${YOU}|接\\s*${YOU}`);
/** 等她做完：不是他要來 */
const HER_TURN = new RegExp(`${YOU}(?:先)?[^，,]{0,5}(?:完|好了|醒|到家|下班|回[來来]|空)`);

const LATER_RE = new RegExp(`${LATER}|${SOON}|${SPAN}|${CLOCK}|${DAY}|${DONE}`);
/** 上一小段是條件（先忙一陣、等我開完會），這一小段接「再找你」 */
const LEAD_RE = new RegExp(`${LATER}|${SPAN}|${CLOCK}|${DAY}|${DONE}|先|等我`);
/** 只叫停、沒有在說之後：「等等，我跟你說」「等一下我跟你說一件事」 */
const HOLD_ON = new RegExp(`(?:^|[^，,])(?:${SOON})[^，,]{0,2}我?\\s*(?:要|想)?\\s*(?:跟|和)\\s*${YOU}\\s*(?:[說说]|[講讲])(?![電电話话])`);

const DIGIT: Record<string, number> = { 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function toNumber(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  if (!text.includes("十")) return DIGIT[text] ?? NaN;
  const [tens, ones] = text.split("十");
  return (tens ? DIGIT[tens] ?? NaN : 1) * 10 + (ones ? DIGIT[ones] ?? NaN : 0);
}
const hhmm = (hour: number, minute = 0) => `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

/** 「有一點」「早一點」不是一點鐘 */
const SOME = /(?<!晚)一[點点](?!半|\d|再|就|找|整|[會会])/g;
/** 只寫了做完、到家、幾點，沒有「晚點、待會」這類字 */
const PLAIN_LATER = new RegExp(`${LATER}|${SOON}|先`);
const THEN = /再|就|[會会]|[來来]找/;

function whenOf(text: string): SaidWhen {
  const t = text.replace(/[~～]/g, "");
  if (!/[點点]前|之?前(?:$|[^天])/.test(t)) {
    const half = /半\s*[個个]?\s*(?:小[時时]|[鐘钟][頭头])/.exec(t);
    const span = new RegExp(`(${NUM})\\s*([個个]?)(半?)\\s*(分[鐘钟]|小[時时]|[鐘钟][頭头])(半?)`).exec(t);
    if (span) {
      const n = toNumber(span[1]), hour = !/分/.test(span[4]);
      if (Number.isFinite(n) && n > 0) return { kind: "after", minutes: hour ? n * 60 + (span[3] || span[5] ? 30 : 0) : n };
    }
    if (half) return { kind: "after", minutes: 30 };
  }
  const day = /[後后]天/.test(t) ? 2 : /明天|明[早晚]/.test(t) ? 1 : undefined;
  const at = day ? { day: day as 1 | 2 } : {};
  const spoken = readSpokenTime(t.replace(/点/g, "點").replace(/明早/g, "早上"));
  if (spoken) return { kind: "clock", time: spoken, ...at };
  const bare = new RegExp(`(?:^|[^\\d:：])(?:(\\d{1,2})[:：](\\d{2})|(${NUM})\\s*[點点](半|\\d{1,2})?(?!心|滴|名))`).exec(t);
  if (bare) {
    const hour = bare[1] !== undefined ? Number(bare[1]) : toNumber(bare[3]), minute = bare[1] !== undefined ? Number(bare[2]) : bare[4] === "半" ? 30 : Number(bare[4] ?? 0);
    if (hour >= 1 && hour <= 23 && minute < 60 && !(bare[3] === "一" && !/一\s*[點点](?:半|\d|再|就|找|整)/.test(t))) return { kind: "clock", time: hhmm(hour, minute), ...at, ...(hour <= 12 ? { bare: true as const } : {}) };
  }
  if (/下班|收工|下[課课]|放[學学]/.test(t)) return day ? { kind: "part", time: "18:30", ...at } : { kind: "work" };
  const part = /明早|早上|上午/.test(t) ? "09:00" : /中午/.test(t) ? "12:30" : /下午/.test(t) ? "15:00" : /傍晚/.test(t) ? "18:00" : /睡前/.test(t) ? "22:00" : /晚上|今晚|明晚/.test(t) ? "20:00" : "";
  if (part) return { kind: "part", time: part, ...at };
  if (day) return { kind: "part", time: "10:00", ...at };
  return { kind: "free", ...(new RegExp(`${SOON}|待[會会]|等[會会]|一[會会]兒?`).test(t) ? { soon: true as const } : {}) };
}

/** 別人說的、旁白、狀態都不是他現在說的話 */
const plain = (text: string) => halfWidthDigits(text)
  .replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"\n]*"|（[^）]*）|\([^)]*\)|\*[^*\n]*\*|\[[^\]\n]*\]|【[^】\n]*】/g, " ");

/**
 * 有說就回那一句和他說的時間，沒有或拿不準回 null。
 * names：別的角色的名字（講的是他們就不算）；before：同一次回覆前面那則，條件可能寫在那裡。
 */
export function readSaidWake(text: string, names: readonly string[] = [], before = ""): SaidWake | null {
  const others = names.filter(name => name.trim().length >= 2);
  let found: SaidWake | null = null;
  const lead = plain(before).split(/[。！？!?；;\n]/).filter(part => part.trim()).pop() ?? "";
  for (const sentence of plain(text).match(/[^。！？!?；;]+[。！？!?；;]*/g) ?? []) {
    const asks = /[?？]/.test(sentence);
    const clauses = sentence.replace(/[。！？!?；;]+$/, "").split(/[，,、\n]|\s{2,}|(?<=[\u4e00-\u9fff~～]) (?=[\u4e00-\u9fff])/).map(part => part.trim()).filter(Boolean);
    clauses.forEach((clause, i) => {
      const hit = FIND.exec(clause);
      if (!hit || GO_THERE.test(clause) || HOLD_ON.test(clause)) return;
      const head = clause.slice(0, hit.index + hit[0].length);
      const ahead = clause.slice(0, hit.index);
      // 「忙完了跟你說一聲」「回家跟你說」是現在就在說：做完的事後面要有「再、就、會」
      const now = !PLAIN_LATER.test(clause) && !THEN.test(head) && (/了/.test(ahead) || /[說说講讲報报]/.test(hit[0])) && !new RegExp(`${SPAN}|${CLOCK}`).test(clause);
      const own = LATER_RE.test(clause.replace(SOME, " ")) && !now;
      const prev = i > 0 ? clauses[i - 1] : !found && i === 0 ? lead.split(/[，,、]/).pop()?.trim() ?? "" : "";
      const linked = !own && /^(?:我|那|到[時时])?(?:就)?(?:[會会])?再|^(?:我|那)?(?:就|馬上|马上)?[來来]/.test(clause) && LEAD_RE.test(prev) && !new RegExp(`^(?:${SOON})$`).test(prev);
      if (!own && !linked) return;
      const said = linked ? `${prev}，${clause}` : clause;
      const check = said.replace(FINE, "");
      if ([VAGUE, UNSURE, OTHERS, PAST, HER_TURN].some(re => re.test(check)) || NOT.test(head.replace(FINE, "")) || (linked && NOT.test(prev.replace(FINE, "")))) return;
      if (others.some(name => said.includes(name))) return;
      if (ASK.test(clause) || TAG_ASK.test(clauses[i + 1] ?? "") || (asks && i === clauses.length - 1)) return;
      // 前一小段是「你忙完」「他說」，後面省略了主詞
      if (own && i > 0 && (/[他她]|[說说]$/.test(clauses[i - 1]) && !/我/.test(clause) || HER_TURN.test(clauses[i - 1]) && /^(?:我)?再/.test(clause))) return;
      if (own && i > 0 && new RegExp(`^${YOU}(?:先|去|快)`).test(clauses[i - 1]) && !/我/.test(clause) && !new RegExp(`${LATER}|${SOON}`).test(clause)) return;
      found = { quote: said.replace(/\s+/g, " ").trim(), when: whenOf(said) };
    });
  }
  return found;
}
