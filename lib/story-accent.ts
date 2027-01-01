// lib/story-accent.ts — 劇情的 ~強調~：畫面、朗讀、複製、摘要共用同一個判斷，記號才不會有的地方轉、有的地方露出來。
/** 一對 ~：裡面 60 字內、同一行、兩頭不是空白 */
const PAIR = /(?<!~)~(?!\s)([^~\n<>{};]{1,60})(?<!\s)~(?!~)/g;
/** 語氣詞後面的 ~ 是拖長音（好啦~走吧~），不是強調的開頭 */
const DRAWN_OUT = /[啊呀啦喔哦噢嗯呢嘛吧欸誒嘿哈耶囉咯哼唷喲呦嗨安]$/;

/** 換掉每一段強調；單獨的 ~ 和拖長音照留。drawn：拖長音的 ~ 寫成什麼（畫面會過 Markdown，一對 ~ 會變刪除線） */
export function replaceStoryAccents(text: string, render: (words: string) => string, drawn = "~"): string {
  if (!text.includes("~")) return text;
  let out = "", at = 0;
  PAIR.lastIndex = 0;
  for (let match = PAIR.exec(text); match; match = PAIR.exec(text)) {
    const before = text.slice(at, match.index);
    if (DRAWN_OUT.test(before)) {
      // 這個 ~ 是語氣：從下一個 ~ 重新看
      out += before + drawn;
      at = match.index + 1;
      PAIR.lastIndex = at;
      continue;
    }
    out += before + render(match[1]);
    at = match.index + match[0].length;
  }
  return out + text.slice(at);
}
/** 只留字 */
export const stripStoryAccents = (text: string): string => replaceStoryAccents(text, words => words);
