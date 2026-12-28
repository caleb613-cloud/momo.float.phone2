import { clipText } from "./clip-text";
import { looksLikeJson, parseLlmJson } from "./llm-json";
import type { DiaryEntryBlock, DiaryEntryTodoItem } from "./diary-entry-types";

export type ParsedDiaryEntry = {
  title: string;
  dateLabel: string;
  mood: string;
  weather: string;
  tags: string[];
  body: string;
  blocks: DiaryEntryBlock[];
  /** 寫到一半就停了：先留著半篇，畫面標明 */
  cut?: boolean;
};

/** 正文有沒有寫到一半斷掉。cut 是模型自己回報停在上限；正文已經收好、只是後面的分段沒寫完的不算 */
function bodyCutOff(raw: string, cut: boolean): boolean {
  if (cut) return !/"(?:body|content)"\s*:\s*"(?:[^"\\]|\\.)*"\s*[,}]/.test(raw);
  return looksLikeJson(raw) && /"(?:body|content|text)"\s*:\s*"(?:[^"\\]|\\.)*$/.test(raw);
}

function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? "")
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, maxLength);
}

function cleanMultilineText(value: unknown, maxLength: number): string {
  return cleanText(value, maxLength)
    .replace(/\r\n?/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n");
}

function normalizeTags(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,，、\s]+/)
      : [];
  return Array.from(new Set(raw.map(item => cleanText(item, 16)).filter(Boolean))).slice(0, 5);
}

function normalizeTodoItems(value: unknown): DiaryEntryTodoItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item): DiaryEntryTodoItem | null => {
      if (typeof item === "string") {
        const text = cleanText(item, 120);
        return text ? { text, done: false } : null;
      }
      if (!item || typeof item !== "object") return null;
      const record = item as Record<string, unknown>;
      const text = cleanText(record.text ?? record.content ?? record.title, 120);
      if (!text) return null;
      return { text, done: Boolean(record.done ?? record.completed ?? record.checked) };
    })
    .filter((item): item is DiaryEntryTodoItem => Boolean(item))
    .slice(0, 10);
}

function normalizeBlocks(value: unknown, fallbackBody: string): DiaryEntryBlock[] {
  const raw = Array.isArray(value) ? value : [];
  const blocks = raw
    .map((block): DiaryEntryBlock | null => {
      if (typeof block === "string") {
        const text = cleanMultilineText(block, 900);
        return text ? { type: "paragraph", text } : null;
      }
      if (!block || typeof block !== "object") return null;
      const record = block as Record<string, unknown>;
      const type = cleanText(record.type, 32).toLowerCase();

      if (type === "todo" || type === "todos" || type === "list") {
        const items = normalizeTodoItems(record.items ?? record.todos ?? record.list);
        if (items.length === 0) return null;
        return {
          type: "todo",
          title: cleanText(record.title ?? record.heading, 40),
          items,
        };
      }

      if (type === "correction" || type === "strike" || type === "redaction") {
        const text = cleanText(record.text ?? record.from ?? record.old, 220);
        const replacement = cleanText(record.replacement ?? record.to ?? record.new, 220);
        if (!text && !replacement) return null;
        return { type: "correction", text: text || replacement, replacement: replacement || undefined };
      }

      if (type === "image" || type === "picture" || type === "photo") {
        const description = cleanMultilineText(record.description ?? record.prompt ?? record.text ?? record.alt, 420);
        if (!description) return null;
        return {
          type: "image",
          caption: cleanText(record.caption ?? record.title, 80),
          description,
        };
      }

      if (type === "quote") {
        const text = cleanMultilineText(record.text ?? record.content ?? record.body, 500);
        return text ? { type: "quote", text } : null;
      }

      const text = cleanMultilineText(record.text ?? record.content ?? record.body, 900);
      return text ? { type: "paragraph", text } : null;
    })
    .filter((block): block is DiaryEntryBlock => Boolean(block))
    .slice(0, 18);

  if (blocks.length > 0) return blocks;

  const paragraphs = cleanMultilineText(fallbackBody, 3000)
    .split(/\n{2,}|\n/)
    .map(text => text.trim())
    .filter(Boolean)
    .slice(0, 10);

  return paragraphs.length > 0
    ? paragraphs.map(text => ({ type: "paragraph", text }))
    : [];
}

function blockLength(block: DiaryEntryBlock): number {
  if (block.type === "correction") return Math.max(block.text.length, block.replacement?.length ?? 0);
  if (block.type === "image") return block.description.length;
  if (block.type === "todo") return block.items.reduce((sum, item) => sum + item.text.length, 0);
  return block.text.length;
}

/**
 * 手記要顯示的段落。回覆寫到一半被截斷時，分段會比正文短一大截，這時改顯示收到的完整正文（圖片段留著）；
 * 舊資料只有 body 沒有 blocks 也走這裡。只影響顯示，不改存檔。
 */
export function readableDiaryBlocks(entry: { body: string; blocks: DiaryEntryBlock[] }): DiaryEntryBlock[] {
  const { blocks } = entry;
  const body = entry.body.trim();
  if (blocks.length > 0) {
    const shown = blocks.reduce((sum, block) => sum + blockLength(block), 0);
    if (body.length - shown < 20 || shown > body.length * 0.8) return blocks;
  }
  const paragraphs = body.split(/\n+/).map(text => text.trim()).filter(Boolean);
  return [
    ...(paragraphs.length ? paragraphs : [body]).map((text): DiaryEntryBlock => ({ type: "paragraph", text })),
    ...blocks.filter(block => block.type === "image"),
  ];
}

export function parseDiaryEntryContent(content: string, finishedEarly = false): ParsedDiaryEntry {
  const trimmed = content.trim();
  const cut = bodyCutOff(trimmed, finishedEarly) ? { cut: true } : {};
  const parsed = parseLlmJson(trimmed);

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    // 直接寫成一篇文字也收；想寫 JSON 卻讀不出來的不能把原始碼當日記存起來
    const body = looksLikeJson(trimmed) ? "" : cleanMultilineText(trimmed, 3000);
    if (!body) throw new Error("這篇沒寫完整，再試一次");
    return {
      title: clipText(body, 20) || "未命名日記",
      dateLabel: "",
      mood: "",
      weather: "",
      tags: [],
      body,
      blocks: normalizeBlocks([], body),
      ...cut,
    };
  }

  const record = parsed as Record<string, unknown>;
  const body = cleanMultilineText(record.body ?? record.content ?? record.text, 6000);
  const blocks = normalizeBlocks(record.blocks ?? record.sections ?? record.items, body);
  const combinedBody = body || blocks.map(block => {
    if (block.type === "paragraph" || block.type === "quote") return block.text;
    if (block.type === "correction") return block.replacement || block.text;
    if (block.type === "image") return block.description;
    if (block.type === "todo") return block.items.map(item => `${item.done ? "完成" : "待辦"}：${item.text}`).join("\n");
    return "";
  }).filter(Boolean).join("\n\n");

  // 只有標題、沒有內容：不存成一篇空日記
  if (!combinedBody) throw new Error("這篇沒寫完整，再試一次");

  return {
    title: cleanText(record.title ?? record.heading, 80) || clipText(combinedBody, 20) || "未命名日記",
    dateLabel: cleanText(record.dateLabel ?? record.date ?? record.date_label, 40),
    mood: cleanText(record.mood, 60),
    weather: cleanText(record.weather, 60),
    tags: normalizeTags(record.tags ?? record.labels),
    body: combinedBody,
    blocks,
    ...cut,
  };
}

export function formatDiaryEntryContext(entries: Array<{
  characterName: string;
  title: string;
  dateLabel: string;
  mood: string;
  weather: string;
  tags?: string[];
  body: string;
  createdAt: string;
}>): string {
  const active = [...entries]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 12);
  if (active.length === 0) return "暫無日記";

  return active.map((entry, index) => [
    `#${index + 1}`,
    `author: ${entry.characterName}`,
    `date: ${entry.dateLabel || entry.createdAt}`,
    `title: ${entry.title}`,
    entry.mood ? `mood: ${entry.mood}` : "",
    entry.weather ? `weather: ${entry.weather}` : "",
    entry.tags?.length ? `tags: ${entry.tags.join("、")}` : "",
    `body: ${cleanMultilineText(entry.body, 520)}`,
  ].filter(Boolean).join("\n")).join("\n\n");
}
