// 劇情書架要列的東西。一本＝一個見面對象（角色或多人組），裡面的主線、分線是章節。只讀，不建立也不改任何會話。
import { clipText } from "./clip-text";
import type { StoryGroup, StoryMessage, StoryOwnerType, StorySession } from "./story-storage";

/** 跟誰：一位角色，或一個多人組 */
export type StoryCast = {
  ownerType: StoryOwnerType;
  ownerId: string;
  /** 出面的那位（多人組是第一位還在的） */
  characterId: string;
  characterIds: string[];
  name: string;
};
export type StoryShelfBook = {
  key: string;
  cast: StoryCast;
  /** 照章節先後；沒寫過的主線不算一章 */
  sessions: StorySession[];
  /** 上次停在哪一章 */
  current: StorySession;
  /** 第幾章，從 1 起；停在沒寫過的主線是 0 */
  chapter: number;
  lastAt: string;
  cover?: string;
};

type Person = { id: string; name: string };
export const storyCastKey = (cast: Pick<StoryCast, "ownerType" | "ownerId">) => `${cast.ownerType}:${cast.ownerId}`;

/** 可以選的對象：看得到的角色在前，多人組在後 */
export function storyCasts(people: readonly Person[], everyone: readonly Person[], groups: readonly StoryGroup[]): StoryCast[] {
  const known = new Set(everyone.map((person) => person.id));
  return [
    ...people.map((person): StoryCast => ({ ownerType: "single", ownerId: person.id, characterId: person.id, characterIds: [person.id], name: person.name })),
    ...groups.flatMap((group): StoryCast[] => {
      const characterId = group.characterIds.find((id) => known.has(id));
      return characterId ? [{ ownerType: "group", ownerId: group.id, characterId, characterIds: group.characterIds, name: group.name }] : [];
    }),
  ];
}

const isMain = (session: StorySession) => (session.branchId || "main") === "main";
/** 只是打開過、什麼都沒寫的主線不算一本 */
const started = (session: StorySession) => Boolean(!isMain(session) || session.lastMessageId || session.lastMessageAt || session.autoStartPrompt);
/**
 * 算章數的那幾章。自己開故事時會先放一條主線，還沒寫就不算，不然第一個故事會變成第二章；只有它一條時它就是第一章。
 * 標題、目錄、書架、匯出都用這一份。
 */
export function storyChapters(sessions: readonly StorySession[]): StorySession[] {
  const written = sessions.filter(started);
  return written.length ? written : [...sessions];
}
/** 第幾章，從 1 起；不算一章的是 0 */
export const storyChapterOf = (sessions: readonly StorySession[], id: string) => storyChapters(sessions).findIndex((session) => session.id === id) + 1;

const timeOf = (session: StorySession) => session.lastMessageAt || (session.lastMessageId ? session.updatedAt : "") || "";

export function storyShelfBooks(casts: readonly StoryCast[], sessionsOf: (cast: StoryCast) => StorySession[], pages: Record<string, string>): StoryShelfBook[] {
  return casts.flatMap((cast): StoryShelfBook[] => {
    const sessions = sessionsOf(cast);
    if (!sessions.length || (cast.ownerType === "single" && !sessions.some(started))) return [];
    const key = storyCastKey(cast);
    const main = sessions.find(isMain) ?? sessions[0];
    const current = sessions.find((session) => session.id === pages[key]) ?? main;
    const lastAt = sessions.map(timeOf).reduce((latest, at) => (at > latest ? at : latest), "");
    return [{ key, cast, sessions: storyChapters(sessions), current, chapter: storyChapterOf(sessions, current.id), lastAt, cover: main.storyAvatar }];
  }).sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** 只留讀者看得到的字：思考、狀態列、小劇場、標籤都拿掉 */
export function storyPlainText(text: string): string {
  return text
    .replace(/<!--RHR-FOLD:(?:think|thinking|story_status|story_theater|summary)-->[\s\S]*?<!--\/RHR-FOLD-->/gi, "")
    .replace(/<(?:think|thinking|story_status|story_theater|summary)[^>]*>[\s\S]*?<\/(?:think|thinking|story_status|story_theater|summary)>/gi, "")
    // 思考寫到一半沒收尾的，收到正文為止
    .replace(/<think(?:ing)?\b[^>]*>[\s\S]*?(?=<content\b|$)/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 上次寫到哪一句：最後一段正文的結尾，太短就多帶一句 */
export function storyLastLine(messages: readonly Pick<StoryMessage, "role" | "rawContent" | "renderedContent">[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === "system") continue;
    const text = storyPlainText(messages[i].renderedContent || messages[i].rawContent).replace(/[*_#]/g, "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    const parts = text.match(/[^。！？]*[。！？]+[」』”）]*|[^。！？]+$/g) ?? [text];
    let line = "";
    while (parts.length && Array.from(line).length < 12) line = `${parts.pop()}${line}`;
    line = line.trim();
    return Array.from(line).length > 60 ? `${clipText(line, 60)}…` : line;
  }
  return "";
}
