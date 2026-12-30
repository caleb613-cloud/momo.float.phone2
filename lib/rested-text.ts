// lib/rested-text.ts — 送出去的近況和記憶裡，只在講「她叫我別提那件事」的句子先拿掉：留著他又會寫「妳叫我不要提…」。
// 只看「先不要提的事」清單上的詞，只改這次送出的文字；存著的記憶、聊天、召回都不動。分不清的一律留著。
import { loadCharacters } from "./character-storage";
import { restedTopicsOf } from "./rested-topics";
import { loadUserIdentities } from "./settings-storage";

const OFTEN = "(?:再|又|一直|老是|總是|每次|每句|每天|天天|常常|都|整天|一天到晚|動不動就?|跟我|給我)*";
/** 叫他別提、聽膩了、怎麼一直提 */
const ASKED = new RegExp(`(?:不要|別|不准|不許|不用|禁止|不想|不能|不可以|不喜歡)(?:我|你|他)?${OFTEN}(?:提|說|講|聊|談|扯|聽)|[聽講]膩|(?:怎麼|幹嘛|為什麼)(?:又|還|都)?(?:一直|老是|總是|每次|每天|天天|整天)(?:在|都)*(?:提|講|聊|扯)`);
/** 他答應不提 */
const PROMISED = /(?:答應|保證|我)[^，,。]{0,6}?(?:不會?|別)(?:再)?(?:提|說|講|聊|談)/;
/** 這種句子裡會有的字；拿掉之後還有別的字，就是還講了別的事 */
const FILLER = /可不可以|能不能|好不好|為什麼|一天到晚|笑著|明確|認真|直接|特地|剛剛|剛才|已經|曾經|昨天|今天|前天|昨晚|今晚|早上|中午|下午|晚上|最近|之前|以前|以後|之後|警告|抗議|抱怨|提醒|要求|拜託|告訴|表示|希望|答應|保證|知道|覺得|不耐煩|不高興|生氣|對方|使用者|一直|老是|總是|每次|每句|每天|天天|常常|整天|動不動|不要|不准|不許|不用|不能|不可以|不會|不想|不喜歡|禁止|可以|怎麼|幹嘛|這件|那件|這個|那個|這種|事情|話題|玩笑|關於|有關|有點|換個|別的|我們|一次|兩次|好幾次|很多次|自己|主動|除非|[我你妳您他她叫要請說講告跟對過給讓就才又還曾會再別不提聊談扯聽到起膩煩很太好行嗯的了啦喔哦呢吧嗎啊嘛欸都在有問是那這事次等月日號年點分天前]/g;
const ORDERS = "叫|要|請|警告|拜託|要求|希望|讓|提醒";
const TELLS = `${ORDERS}|說|問|不想|不喜歡|不准|不許|抗議|抱怨|表示`;
const LINKS = /^(?:所以|但|不過|可是|於是|結果|才|就|而|也|還|並|又|後來|不然|否則|因此|因為|然後|卻|反而)/;
const DANGLING = /(?:說|覺得|因為|所以|但|但是|想|知道|結果|跟我|對我|告訴我|問我|叫我|如果|雖然|除非)$/;
/** 一行開頭的項目符號、標籤、日期、「誰：」 */
const HEAD = /^\s*(?:[-•*]\s*)?(?:當時記下：)?(?:\[[^\]\n]*\]\s*)*(?:【[^】\n]*】)?(?:(?:今天|昨天|\d+ (?:天|週|個月|年)前)（[^）\n]*）\s*|搬來的舊事\s*|\d{1,4}(?:\/\d{1,2}){1,2}\s+)?/;
const SPEAKER = /^([^\s：:，,。！!？?「」『』（）]{1,16})((?:（[^）\n]*）)*)(?:：|: ?)/;
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const either = (names: readonly string[]) => names.filter(Boolean).sort((a, b) => b.length - a.length).map(escaped).join("|");
const hasWords = (text: string) => /[\p{Script=Han}a-zA-Z]/u.test(text);

type Names = { him: string[]; her: string[] };
type Voice = "none" | "her" | "him" | "other";

function makeTest(words: readonly string[], names: Names) {
  const him = either(names.him), her = either(names.her);
  const people = new RegExp(either([...names.him, ...names.her]), "g");
  /** 他叫她別提：方向相反，不是這件事 */
  const reversed = new RegExp(`(?:我|${him})[^，,。！？]{0,4}?(?:${ORDERS})(?:她|妳|你|您|對方|${her})`);
  const told = new RegExp(`(?:她|他|妳|你|您|對方|${her})[^。]{0,10}?(?:${TELLS})`);
  /** 這幾個字是不是只在講「叫他別提」。afterOne：前一句剛拿掉，這句可以不寫是哪件事 */
  return (text: string, voice: Voice, afterOne: boolean): boolean => {
    if (!afterOne && !words.some(word => text.includes(word))) return false;
    const bare = words.reduce((rest, word) => rest.split(word).join(""), text);
    const promised = PROMISED.test(bare) && voice !== "her";
    // 前一句剛拿掉，接著的「我答應了」也只在講這件事
    if (!promised && !ASKED.test(bare) && !(afterOne && /答應|保證|知道了/.test(bare))) return false;
    if (voice !== "her" && reversed.test(bare)) return false;
    // 「誰：不要再提」：不是她說的，也沒寫是她叫的，就不知道是誰叫誰
    if ((voice === "him" || voice === "other") && !promised && !told.test(bare)) return false;
    if (voice === "other" && promised && !told.test(bare)) return false;
    return !hasWords(bare.replace(people, "").replace(FILLER, ""));
  };
}

/** 一句裡還講了別的：前後都接得起來才只拿掉那幾個字，不然整句留著 */
function trimSentence(sentence: string, words: readonly string[], isRequest: (text: string) => boolean, subject: RegExp): string {
  const parts = sentence.match(/[^，,]+[，,]?/g) ?? [];
  for (let size = parts.length - 1; size >= 1; size -= 1) for (let at = 0; at + size <= parts.length; at += 1) {
    if (!isRequest(parts.slice(at, at + size).join("").replace(LINKS, ""))) continue;
    const before = parts.slice(0, at).join(""), after = parts.slice(at + size).join("");
    if (words.some(word => before.includes(word) || after.includes(word))) return sentence;
    if (after && (LINKS.test(after) || !subject.test(after))) return sentence;
    if (before && (/^(?:因為|如果|雖然|除非|當|要是)/.test(before) || DANGLING.test(before.replace(/[，,]$/, "")))) return sentence;
    const end = /[。！？!?；;…～~」』”）)]+$/.exec(sentence)?.[0] ?? "";
    return after ? before + after : before.replace(/[，,]$/, "") + end;
  }
  return sentence;
}

export function withoutStopRequests(text: string, words: readonly string[], names: Names): string {
  if (!words.length || !words.some(word => text.includes(word))) return text;
  const test = makeTest(words, names);
  const subject = new RegExp(`^(?:她|他|我|你|妳|您|對方|${either([...names.him, ...names.her])})`);
  let dropped = false, changed = false, parentGone = false;
  const lines: string[] = [];
  for (const line of text.split("\n")) {
    const head = HEAD.exec(line)?.[0] ?? "";
    const named = SPEAKER.exec(line.slice(head.length));
    const voice: Voice = !named ? "none" : names.her.includes(named[1]) ? "her" : names.him.includes(named[1]) ? "him" : "other";
    const lead = head + (named?.[0] ?? ""), body = line.slice(lead.length);
    let gone = false;
    const kept = (body.match(/[^。！？!?；;…～~]+(?:[。！？!?；;…～~]+[」』”）)]*)?|[。！？!?；;…～~]+[」』”）)]*/g) ?? []).map(sentence => {
      if (!hasWords(sentence)) return sentence;
      const isRequest = (part: string) => test(part, voice, dropped);
      if (isRequest(sentence)) {
        dropped = gone = true;
        // 引號只開了一半的，留著引號
        const opens = (sentence.match(/[「『]/g) ?? []).length - (sentence.match(/[」』]/g) ?? []).length;
        return opens > 0 ? "「" : opens < 0 ? "」" : "";
      }
      const trimmed = trimSentence(sentence, words, part => test(part, voice, false), subject);
      dropped = false;
      if (trimmed !== sentence) gone = true;
      return trimmed;
    }).join("");
    if (!gone) {
      // 事件盒那一行拿掉了，底下「當時記下」的自成一條，不接到上一件事底下
      lines.push(parentGone && /^ +- /.test(line) ? line.trimStart() : line);
      if (!/^ +- /.test(line)) parentGone = false;
      changed ||= lines.at(-1) !== line;
      continue;
    }
    changed = true;
    if (hasWords(kept.replace(/（[^）]*）/g, ""))) { lines.push((lead + kept).replace(/；\s*$/, "")); parentGone = false; }
    else if (!/^ +- /.test(line)) parentGone = true;
  }
  return changed ? lines.join("\n") : text;
}

/** 這位（或這幾位）的送出用過濾；沒有清單就原樣還回去 */
export function quietFor(characterIds: string | readonly string[]): (text: string) => string {
  const ids = typeof characterIds === "string" ? [characterIds] : characterIds;
  const words = [...new Set(ids.flatMap(id => restedTopicsOf(id).map(item => item.word)))];
  if (!words.length) return text => text;
  const him = loadCharacters().filter(item => ids.includes(item.id)).map(item => item.name?.trim()).filter((name): name is string => Boolean(name));
  const her = [...loadUserIdentities().map(item => item.name?.trim() ?? "").filter(Boolean), "使用者", "對方", "{{user}}"];
  return text => (text ? withoutStopRequests(text, words, { him: him.length ? him : ["角色"], her }) : text);
}

/** 時間線：整條只剩標籤的就不放 */
export function quietEvents<T extends { kind: string }>(items: T[], quiet: (text: string) => string): T[] {
  let changed = false;
  const out = items.flatMap(item => {
    if (item.kind !== "event") return [item];
    const { text } = item as T & { text: string }, next = quiet(text);
    if (next === text) return [item];
    changed = true;
    return hasWords(next.replace(/\[[^\]\n]*\]|【[^】\n]*】/g, "")) ? [{ ...item, text: next }] : [];
  });
  return changed ? out : items;
}

/** 一條一條的近況：整條都是的就不放 */
export const quietList = (list: string[], quiet: (text: string) => string): string[] => list.flatMap(text => {
  const next = quiet(text);
  return next === text ? [text] : hasWords(next) ? [next] : [];
});
