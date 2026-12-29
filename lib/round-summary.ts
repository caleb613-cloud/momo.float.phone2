// lib/round-summary.ts — 線下（私聊、群聊）和劇情每輪附的摘要：要寫什麼、進記憶最多取多少。
// 摘要漏寫的，長期記憶就不會有，所以寫細一點；跟正文分開，不顯示在正文裡。

/** 進記憶時大約取幾個字；最後一句跨過去就寫完它 */
export const ROUND_SUMMARY_MAX = 800;
/** 為了寫完最後一句，最多放寬到這裡 */
export const ROUND_SUMMARY_HARD_MAX = 1200;

/** 群聊的摘要每個成員都會讀到：只寫看得出來的感受 */
const GROUP_FEELING = "在場角色看得出來的感受";

/** 她不要的也要記：漏了的話，之後只剩約定，他會一直提 */
const REFUSALS = "、對方說過不要或不要再提的事";

/** 三個地方和補提共用的要求。feeling：誰的感受、寫到哪裡 */
const HIS_FEELING = "{{char}}當下的感受（正文沒寫到的也寫在這裡）";
/** 上一版：會讓他以為正文不該寫感受 */
const PREV_HIS_FEELING = "{{char}}當下的感受（正文照寫法不寫出來的感受，只寫在這裡）";
export function roundSummaryDetail(feeling = HIS_FEELING, user = "{{user}}"): string {
  return `照這一輪的內容寫：平淡的短寫，有事的約 150～400 字。留下發生了什麼、在哪裡、約定和答應的事${REFUSALS}、關鍵的話是誰說的、${feeling}、關係或狀態的變化、還沒完的事。禁止編正文沒有的事，禁止替${user}補想法或感受，禁止把猜測寫成事實，禁止抄寫景和比喻。摘要是另外寫的，正文的篇幅不因此縮短`;
}

export const OFFLINE_SUMMARY_SCOPE_RULE = "- <{{offlineSummaryTag}}> 中只寫本輪互動發生的事，寫成一段，不要總結前文。";
export const OFFLINE_SUMMARY_RULE = `- <{{offlineSummaryTag}}> 用第三人稱、事實化地寫，不要寫成角色獨白。${roundSummaryDetail()}。`;
export const GROUP_OFFLINE_SUMMARY_SCOPE_RULE = "- <{{offlineSummaryTag}}> 中只寫本輪群體互動發生的事，寫成一段大家共享的事件總結，不按角色分段，也不總結前文。這一輪如果有事不是全員都知道（有人先離開、隔著門、私下說的），那件事不寫進這裡，另外加一個欄位，寫明誰知道：<{{offlineSummaryTag}}_private 知道的人=\"名字、名字\">那件事</{{offlineSummaryTag}}_private>；全員都知道就不要加。";
export const GROUP_OFFLINE_SUMMARY_RULE = `- <{{offlineSummaryTag}}> 用第三人稱、事實化地寫，會寫入每個群成員的短期記憶，只寫在場的人都看得到或聽得到的。${roundSummaryDetail(GROUP_FEELING)}。`;
export const STORY_SUMMARY_RULE = `- <summary> 用第三人稱寫。${roundSummaryDetail()}`;

/** 以前的出廠原文：存著的副本送出前逐字換新，改過的不動 */
export const LEGACY_ROUND_SUMMARY_RULES: ReadonlyArray<readonly [string, string]> = [
  ["- <{{offlineSummaryTag}}> 中只寫本輪互動形成的一條事件總結，不要總結前文，不要羅列多條事件。", OFFLINE_SUMMARY_SCOPE_RULE],
  ["- <{{offlineSummaryTag}}> 必須簡潔、事實化，適合寫入短期記憶事件流；不要寫成角色獨白。", OFFLINE_SUMMARY_RULE],
  ["- <{{offlineSummaryTag}}> 中只寫本輪群體互動形成的一條共享事件總結，不要按角色分別總結，不要總結前文。", GROUP_OFFLINE_SUMMARY_SCOPE_RULE],
  ["- <{{offlineSummaryTag}}> 必須簡潔、事實化，系統會把這一條共享事件寫入每個群成員的短期記憶事件流。", GROUP_OFFLINE_SUMMARY_RULE],
  ["- <summary> 保持簡潔，概括關鍵事件、關係變化、情緒推進", STORY_SUMMARY_RULE],
  // 上一版（還沒分開只有部分人知道的事）
  ["- <{{offlineSummaryTag}}> 中只寫本輪群體互動發生的事，寫成一段共享的事件總結，不要按角色分段，不要總結前文。", GROUP_OFFLINE_SUMMARY_SCOPE_RULE],
  // 上一版（還沒寫她不要的也要記）
  ...[OFFLINE_SUMMARY_RULE, GROUP_OFFLINE_SUMMARY_RULE, STORY_SUMMARY_RULE].map(rule => [rule.split(REFUSALS).join(""), rule] as const),
  // 上一版（說正文不寫感受）；更早連「不要的也要記」都沒有
  ...[OFFLINE_SUMMARY_RULE, STORY_SUMMARY_RULE].map(rule => rule.split(HIS_FEELING).join(PREV_HIS_FEELING)).flatMap((old, i) => {
    const rule = [OFFLINE_SUMMARY_RULE, STORY_SUMMARY_RULE][i];
    return [[old, rule], [old.split(REFUSALS).join(""), rule]] as const;
  }),
];

/** who：標示用的名單；to：確定是誰、可以分送的名字（認不清的不在裡面） */
export type PrivateSummary = { who: string[]; to: string[]; text: string };

/** 「甲和乙」「甲 乙」的每一種拆法；每一段都要是認得的名字 */
function readings(text: string, names: readonly string[], from = 0): string[][] {
  return names.filter(name => text.startsWith(name, from)).flatMap(name => {
    const end = from + name.length;
    if (end === text.length) return [[name]];
    const gap = /^(?:\s*[和與及/]\s*|\s+)/.exec(text.slice(end));
    return gap ? readings(text, names, end + gap[0].length).map(rest => [name, ...rest]) : [];
  });
}
/**
 * 名單上是哪幾位。known 是認得的名字，同名的兩位就列兩次。
 * 整段就是一個名字的照那個名字（名字裡可以有「和」）；同名、拆法不只一種、有一段不認得的，都當作分不清，不分送。
 */
function audienceOf(list: string, known: readonly string[]): Pick<PrivateSummary, "who" | "to"> {
  const text = list.trim(), names = [...new Set(known)].filter(Boolean);
  const alone = (name: string) => known.filter(item => item === name).length === 1;
  // 名字裡有頓號逗號：只有整串就是他才認得出來
  const whole = names.includes(text) || names.some(name => /[、，,]/.test(name) && text.includes(name));
  const parts = whole ? [text] : text.split(/[、，,]/).map(part => part.trim()).filter(Boolean);
  const who = new Set<string>(), to = new Set<string>();
  for (const part of parts) {
    const ways = names.includes(part) ? [[part]] : readings(part, names);
    if (!ways.length && !/[和與及/\s、，,]/.test(part)) who.add(part); // 不在群裡的人：只標示
    for (const name of ways[0] ?? []) if (alone(name) && ways.every(way => way.includes(name))) { who.add(name); to.add(name); }
  }
  return { who: [...who], to: [...to] };
}
/** 群聊線下「只有這幾位知道」的那幾件事（寫在原文裡，不另外存）。known 見 audienceOf */
export function privateSummaries(raw: string | undefined, summaryTag: string, known: readonly string[]): PrivateSummary[] {
  if (!raw) return [];
  const tags = [...new Set([summaryTag, "summary"])].map(tag => tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return [...raw.matchAll(new RegExp(`<(${tags})_private([^>]*)>([\\s\\S]*?)</\\1_private>`, "g"))].map(match => ({
    ...audienceOf(/=\s*(?:"([^"]*)"|“([^”]*)”|「([^」]*)」|'([^']*)'|["“”「']?([^"”」'>]*))/.exec(match[2])?.slice(1).find(item => item !== undefined) ?? "", known),
    text: match[3].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
  })).filter(item => item.text);
}
/** 標出誰知道的那一行 */
export const privateSummaryLine = (item: Pick<PrivateSummary, "who">, text: string): string => `（只有${item.who.join("、")}知道，其他人不知情）${text}`;
/** 顯示和存正文前拿掉 */
export const withoutPrivateSummaries = (text: string): string => text.replace(/<([^<>\s/]+_private)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/g, "").trim();

/** 模型漏寫摘要時補提的那句（原本就有的請求，不另外多打） */
export function missingSummaryRequest(summaryTag: string, charName: string | null, user: string): string {
  const feeling = charName ? `${charName}當下的感受` : GROUP_FEELING;
  return `剛才的回覆裡沒有輸出 <${summaryTag}> 摘要。請只針對上面這段補一段第三人稱摘要。${roundSummaryDetail(feeling, user)}。嚴格按以下格式輸出，不要輸出任何其他內容：\n<${summaryTag}>摘要</${summaryTag}>`;
}

/**
 * 超過上限時把跨過去的那句寫完；那句長到放寬後還沒完，就退到前一個句尾。
 * 半句話進記憶會變成別的意思（後半常是更正），整段都沒有句尾才照字數切。
 */
export function clipAtSentence(text: string, max = ROUND_SUMMARY_MAX, hard = Math.round(max * ROUND_SUMMARY_HARD_MAX / ROUND_SUMMARY_MAX)): string {
  if (text.length <= max) return text;
  const ends = [...text.slice(0, hard).matchAll(/[。！？!?]+[」』）)”"]*|」(?=\s|$)/g)].map(mark => mark.index + mark[0].length);
  const end = ends.find(at => at >= max) ?? ends.at(-1);
  return end ? text.slice(0, end) : `${text.slice(0, max)}…`;
}
