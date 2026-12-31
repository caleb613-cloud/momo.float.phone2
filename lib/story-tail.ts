// lib/story-tail.ts — 劇情正文尾部（狀態列、小劇場）與摘要的顯示判斷。純函式，解析器與渲染器共用。

import { unwrapModelFence } from "./model-wrap";

/** 劇情頁固定的尾部摺疊標籤 */
export const STORY_TAIL_TAGS = ["story_status", "story_theater"] as const;

const PLACEHOLDER = /^(無|无|暫無|暂无|沒有|没有|空|略|none|null|nil|n\/a|na|tbd|todo)$/i;

/**
 * 狀態列／小劇場的內容是不是空的：拿掉標籤、註解，每行去掉「欄位名｜」後只剩標點、空白或「無」之類的佔位，就算空。
 * 空的不顯示摺疊塊，有內容才顯示。
 */
export function isBlankStoryTail(content: string): boolean {
  const text = (content || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ");
  return text.split(/\n+/).every((line) => {
    // 一格一格看：同一行兩格都寫「無」也是空的
    return line
      .split(/\s{2,}|\t/)
      .map((cell) => cell.replace(/^[^｜|:：\n]{0,12}[｜|:：]/, "").replace(/[\s\p{P}\p{S}]/gu, ""))
      .every((value) => !value || PLACEHOLDER.test(value));
  });
}

function escapeTag(tag: string): string {
  return tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 從要顯示的正文裡拿掉摘要（<summary> 與預設的自訂摘要標籤）；摘要另外存給記憶與 recent_story 用，不出現在正文。 */
export function stripStorySummary(text: string, summaryTag?: string): string {
  const tags = Array.from(new Set(["summary", (summaryTag || "").trim()].filter(Boolean)));
  let out = text;
  for (const tag of tags) {
    out = out.replace(new RegExp(`<${escapeTag(tag)}>[\\s\\S]*?<\\/${escapeTag(tag)}>`, "gi"), "");
  }
  return out;
}

/** 成對收尾的區塊和註解（不含 <content>）。同名的取最內層：草稿裡順口提到的「<summary>」不會一路吃到真的那段後面 */
const TAGGED_BLOCK = /<!--[\s\S]*?-->|<(think|thinking|thought)\b[^<>]*>[\s\S]*?<\/\1\s*>|<(?!content[\s>\/])([^\s<>\/!]+)(?:\s[^<>]*)?>(?:(?!<\2[\s>])[\s\S])*?<\/\2\s*>/gi;
const FIELD_OPEN = /<(?:summary|story_status|story_theater|his_side|story_file|story_ending|story_world)\b/i;

/** <content> 裡有沒有字：只有空白、標籤、或只包著狀態列／摘要這類區塊的都算空 */
const hasStoryWords = (inner: string): boolean => /[\p{L}\p{N}]/u.test(inner.replace(TAGGED_BLOCK, " ").replace(/<\/?[^\s<>\/!][^<>]*>/g, " "));

/** 真正包著正文的那個 <content> 從哪裡開始；沒有或拿不準是 -1 */
function storyContentStart(text: string): number {
  const tagged = Array.from(text.matchAll(TAGGED_BLOCK), (found) => [found.index, found.index + found[0].length] as const);
  for (const open of text.matchAll(/<content(?:\s[^<>]*)?>/gi)) {
    const at = open.index;
    // 思考或別的標籤裡提到的 <content> 不是正文
    if (tagged.some(([from, to]) => at >= from && at < to)) continue;
    const rest = text.slice(at + open[0].length);
    const next = /<\/content\s*>|<content[\s>]/i.exec(rest);
    const closed = Boolean(next?.[0].startsWith("</"));
    let inner = next ? rest.slice(0, next.index) : rest;
    const ownLine = /(?:^|\n)[ \t\u3000]*$/.test(text.slice(0, at));
    if (closed) {
      // 句子中間短短一對，多半是在講格式
      if (!ownLine && !inner.includes("\n") && inner.trim().length < 20) continue;
    } else {
      // 沒收尾的只認自己單獨一行的
      if (!ownLine || !/^[ \t\u3000]*\r?\n/.test(rest)) continue;
      const field = inner.replace(TAGGED_BLOCK, (block) => " ".repeat(block.length)).search(FIELD_OPEN);
      if (field >= 0) inner = inner.slice(0, field);
    }
    if (hasStoryWords(inner)) return at;
  }
  return -1;
}

/**
 * <content> 裡有字時，它前面沒有標籤的字是模型的草稿：不顯示、也不送進下一輪。
 * 前面成對的標籤區塊（思考、狀態列、小劇場、摘要、故事檔案…）照原樣留著。
 * 沒有 <content>、裡面是空的、前面本來就沒有草稿：原文照回。只用在模型寫的內容；存檔的原文不改。
 */
export function dropStoryDraft(raw: string): string {
  // 每輪組前文都會經過：沒有這個標籤就不往下掃
  if (!/<content/i.test(raw)) return raw;
  const text = unwrapModelFence(raw);
  const at = storyContentStart(text);
  if (at <= 0) return raw;
  const before = text.slice(0, at);
  const kept: string[] = [];
  let loose = "", end = 0;
  for (const found of before.matchAll(TAGGED_BLOCK)) {
    loose += before.slice(end, found.index);
    end = found.index + found[0].length;
    kept.push(found[0]);
  }
  let tail = before.slice(end);
  // 寫到一半沒收尾的摘要、狀態列這類欄位：自己一行開始的，從那裡起照舊留著
  const field = tail.search(new RegExp(`(?<=^|\\n)[ \\t\\u3000]*${FIELD_OPEN.source}[^<>]*>`, "i"));
  if (field >= 0) {
    kept.push(tail.slice(field).trim());
    tail = tail.slice(0, field);
  }
  if (!(loose + tail).trim()) return raw;
  return [...kept, text.slice(at)].join("\n");
}
