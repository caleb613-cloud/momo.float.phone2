// 在場的大字引言：實錄裡找得到的話才加引號、署名；找不到就用題名。封面和內頁共用。
import type { InterviewIssue, InterviewMessage } from "./interview-magazine-types";

const PAUSE = /[「」『』“”"\s，。、！？；：,.!?;:…—~～]/;
const PAUSES = new RegExp(PAUSE, "g");
/** 每個字，和它後面接的標點 */
type Bare = { text: string; after: string[] };
function bareText(text: string): Bare {
  const out: Bare = { text: "", after: [] };
  for (let i = 0; i < text.length; i += 1) {
    if (!PAUSE.test(text[i])) { out.text += text[i]; out.after.push(""); }
    else if (out.after.length) out.after[out.after.length - 1] += text[i];
  }
  return out;
}

/** 截掉的前半段是否定、反問或假裝：「我並非／拒絕／怎麼可能 ＋ 願意去」 */
const NEGATED = /(?:不|沒有?|未|無法|沒辦法|(?<![特分個])別|[並絕]非|拒絕|休想|假裝|誰|怎麼(?:可能|會)|哪(?:可能|會))(?:太|是|會|想|要|能|敢|很|再|真的|那麼|這麼|說|算|以為|打算|可能|願意|肯|答應|同意|我){0,3}$/;
/** 截掉的後半段才說不是：「願意去才怪」「去看房子是不可能的」 */
const TAKEN_BACK = /^(?:是|根本|絕對|這種事)*(?:才怪|想得美|免談|不可能|辦不到|不行)/;
const ASKING = /[嗎呢]$|什麼|誰|哪|怎|幾/;
/** 截下來的這段意思有沒有反過來：前面的「不」被截掉、後面的反問被截掉、「不，可以」連成「不可以」 */
function meaningKept(piece: Bare, said: Bare, at: number): boolean {
  let clause = at;
  while (clause > 0 && !said.after[clause - 1]) clause -= 1;
  if (NEGATED.test(said.text.slice(clause, at))) return false;
  const end = at + piece.text.length;
  const rest = said.text.slice(end);
  if (/^才怪/.test(rest) || (!said.after[end - 1] && TAKEN_BACK.test(rest))) return false;
  if (!ASKING.test(piece.text) && !/[?？]/.test(piece.after.at(-1) ?? "") && (/^嗎/.test(rest) || /[?？]/.test(said.after[end - 1]))) return false;
  return !piece.after.some((_after, i) => i < piece.after.length - 1 && /[不沒別]/.test(piece.text[i]) && !piece.after[i] !== !said.after[at + i]);
}

/** 這句話是哪位嘉賓說的；中間用……省略的，每一截都要在同一則回答裡 */
export function findQuoteSpeaker(quote: string, transcript: InterviewMessage[]): string {
  const pieces = quote.split(/…+|\.{3,}/).map(bareText).filter(piece => piece.text);
  if (pieces.length === 0 || pieces.map(piece => piece.text).join("").length < 2) return "";
  const speakers = new Set(transcript.filter(message => {
    if (message.role !== "character") return false;
    const plain = message.content.replace(PAUSES, "");
    if (!pieces.every(piece => plain.includes(piece.text))) return false;
    const said = bareText(message.content);
    let from = 0;
    return pieces.every(piece => {
      let at = said.text.indexOf(piece.text, from);
      while (at >= 0 && !meaningKept(piece, said, at)) at = said.text.indexOf(piece.text, at + 1);
      from = at + piece.text.length;
      return at >= 0;
    });
  }).map(message => message.speakerName ?? ""));
  // 好幾位說了一樣的話：分不出是誰，不署名
  return speakers.size === 1 ? [...speakers][0] : "";
}

export type IssueQuote = { text: string; quoted: boolean; speaker: string };

export function getIssueQuote(issue: Pick<InterviewIssue, "article" | "theme" | "transcript">): IssueQuote {
  for (const quote of [issue.article.pullQuote, ...(issue.article.qa ?? []).map(item => item.a)]) {
    const text = quote?.trim();
    if (!text) continue;
    const speaker = findQuoteSpeaker(text, issue.transcript ?? []);
    if (speaker) return { text, quoted: true, speaker };
  }
  return { text: issue.article.title || issue.theme, quoted: false, speaker: "" };
}
