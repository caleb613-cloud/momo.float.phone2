export type VnFrame = {
  bg?: string;       // scene name (e.g. "教室走廊")
  sprite?: string;   // sprite key (e.g. "沈既川/微笑")
  speaker?: string;  // null = narration
  text: string;
  sourceMessageId?: string;
  sourceFrameIndex?: number;
  sourceRole?: VnMessage["role"];
  sourceCreatedAt?: string;
  voiceAudio?: VnFrameAudio;
};

export type VnOptions = { choices: string[] };

export type VnParsedResponse = {
  frames: VnFrame[];
  options: VnOptions | null;
  rawText: string;
};

export type VnBeat = {
  id: string;
  title: string;
  description?: string;
};

export type VnChapterMeta = {
  id: string;
  /** 固定的編號，訊息用它認章；前面的章刪掉也不變。畫面上的第幾章看排在第幾個 */
  index: number;
  title: string;
  subtitle?: string;
  startMessageId: string;
  endMessageId?: string;   // null = active chapter
  archived: boolean;
  summaryContent?: string;
  summaryTimestamp?: string;
  /** 原文改過或刪過、之後還沒重新總結：舊總結留著但不採用 */
  contentChanged?: boolean;
  /** 還原時從另一支手機接進來、跟這邊分頭寫的章才有；值一樣的是同一條 */
  branch?: string;
  beats?: VnBeat[];
  activeBeatIndex?: number;
};

export type VnLayoutPrefs = {
  dialogueY: number;
};

export type VnSession = {
  id: string;
  characterId: string;
  updatedAt: string;
  chapters: VnChapterMeta[];
  /** 目前這章的編號（對 VnChapterMeta.index） */
  activeChapterIndex: number;
  /** 下一章要用的編號；刪過章才有，刪掉的編號不再用 */
  nextChapterIndex?: number;
  lastMessageId?: string;
  lastMessagePreview?: string;
  layoutPrefs?: VnLayoutPrefs;
};

export type VnMessage = {
  id: string;
  sessionId: string;
  role: "user" | "assistant" | "system";
  rawContent: string;
  chapterIndex: number;
  createdAt: string;
  /** 同一毫秒寫下的幾則靠它分先後 */
  seq?: number;
  frameAudio?: Record<number, VnFrameAudio>;
};

export type VnFrameAudio = {
  audioDataUrl: string;
  synthesizedFromText: string;
  updatedAt: string;
};
