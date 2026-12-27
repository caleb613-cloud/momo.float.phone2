// 在場的大字引言：實錄裡找得到的話才加引號、署名；找不到就用題名。封面和內頁共用。
import type { InterviewIssue, InterviewMessage } from "./interview-magazine-types";

const bareText = (text: string): string => text.replace(/[「」『』“”"\s，。、！？；：,.!?;:…—~～]/g, "");

/** 這句話是哪位嘉賓說的；中間用……省略的，每一截都要在同一則回答裡 */
export function findQuoteSpeaker(quote: string, transcript: InterviewMessage[]): string {
  const pieces = quote.split(/…+|\.{3,}/).map(bareText).filter(Boolean);
  if (pieces.length === 0 || pieces.join("").length < 2) return "";
  return transcript.find(message => {
    if (message.role !== "character") return false;
    const said = bareText(message.content);
    let from = 0;
    return pieces.every(piece => {
      const at = said.indexOf(piece, from);
      from = at + piece.length;
      return at >= 0;
    });
  })?.speakerName ?? "";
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
