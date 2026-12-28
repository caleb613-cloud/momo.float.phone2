// lib/reading-engine.ts — LLM integration for Reading feature.
// All prompts go through the preset system via assemblePromptPayload. No extra message push.

import { NO_API_MESSAGE } from "./provider-error-text";
import { unwrapModelFence } from "./model-wrap";
import type { Book, BookChapter, ReadingAnnotation } from "./reading-types";
import type { ChatSession } from "./chat-storage";
import { loadChatMessages, pushChatMessage } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { loadReadingInteractionConfig } from "./reading-storage";
import {
    resolveBinding,
    loadBindingConfig,
    loadApiConfigs,
    loadPresets,
    loadWorldBooks,
    loadRegexes,
    resolveUserIdentity,
} from "./settings-storage";
import {
    assemblePromptPayload,
    type AssemblerInput,
    type LLMMessage,
} from "./llm-prompt-assembler";
import type { ApiConfig, PresetConfig, RegexConfig } from "./settings-types";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { prepareShortTermContext } from "./short-term-assembler";
import { previewMessagesForApi, sendLLMRequest } from "./chat-engine";
import { DEFAULT_READING_BILINGUAL_PROMPT, resolveBilingualPrompt } from "./bilingual-prompt-defaults";

export type ReadingDiscussAction =
    | { type: "add_annotation"; paragraphIndex: number; content: string }
    | { type: "delete_annotation"; annotationId: string }
    | { type: "update_annotation"; annotationId: string; content: string };

export type AnnotationTarget = {
    chapterIndex: number;
    paragraphIndex: number;
    text: string;
};

export type ReadingDiscussContext = {
    chapterTitle: string;
    chapterContent: string;
    annotations: ReadingAnnotation[];
    /** 這次討論實際聚焦的章節（PDF 一頁可能跨章，不一定是畫面上的章節）。 */
    focusChapterIndex?: number;
    /** 這次真的給他看的段落（章節內的編號，從 0 起）。新增批註只限這些。 */
    paragraphIndexes: number[];
};

function buildReadingBilingualInstruction(enabled: boolean, customPrompt?: string): string {
    return resolveBilingualPrompt(enabled, customPrompt, DEFAULT_READING_BILINGUAL_PROMPT);
}

// ── Resolve assembler input for reading context ──

async function resolveReadingInput(
    characterId: string,
    appTags: string[],
    options: {
        bookTitle: string;
        chapterTitle: string;
        chapterContent: string;
        annotationHistory: string;
        history?: ReturnType<typeof loadChatMessages>;
    },
): Promise<{ input: AssemblerInput; apiConfig: ApiConfig | null; preset: PresetConfig | null } | null> {
    const chars = loadCharacters();
    const character = chars.find(c => c.id === characterId);
    if (!character) return null;

    const bindings = loadBindingConfig();
    const slot = resolveBinding(bindings, characterId, "reading");

    const apiConfigId = slot.apiConfigId;
    const presetId = slot.presetId;
    const worldBookIds = slot.worldBookIds || [];
    const regexIds = slot.regexIds || [];
    const userIdentityId = slot.userIdentityId;

    let apiConfig: ApiConfig | null = null;
    if (apiConfigId) {
        apiConfig = loadApiConfigs().find(c => c.id === apiConfigId) ?? null;
    }
    if (!apiConfig) return null;

    const presets = loadPresets();
    let preset: PresetConfig | null = presetId
        ? presets.find(p => p.id === presetId) ?? null
        : null;
    if (!preset) preset = presets.find(p => p.builtIn) ?? presets[0] ?? null;

    const worldBooks = loadWorldBooks().filter(wb => worldBookIds.includes(wb.id));
    const regexes = loadRegexes().filter(r => regexIds.includes(r.id));

    const identities = (await import("./settings-storage")).loadUserIdentities();
    const userIdentity = userIdentityId
        ? identities.find(i => i.id === userIdentityId) || identities[0]
        : identities[0] || null;

    // Memory
    const memConfig = loadMemoryConfig();
    const coreMemories = await retrieveCoreMemoriesForPrompt(characterId, memConfig);
    // 召回用最新的那句話（討論）或正在看的段落（批註），書名只當補充；只用書名會撈不到使用者提到的往事。
    const latestUserText = [...(options.history ?? [])]
        .reverse()
        .find(message => message.role === "user" && String(message.content ?? "").trim());
    const recallQuery = [
        latestUserText ? String(latestUserText.content).slice(0, 800) : options.chapterContent.slice(0, 1500),
        options.chapterTitle,
        options.bookTitle,
    ].filter(Boolean).join("\n");
    const longTermMemories = await retrieveMemoriesForPrompt(characterId, recallQuery, memConfig);

    // Short-term context
    const { recentBlocks, truncatedHistory, unifiedRecentItems } = prepareShortTermContext(characterId, "chat", {
        history: options.history,
        userName: userIdentity?.name ?? "使用者",
        // 批註沒有對話紀錄，最近的私聊要從時間軸帶；陪讀聊天的紀錄就是同一個私聊，再帶一次同一句話會送兩遍
        includeDirectChatEntries: !options.history?.length,
    });
    const readingConfig = loadReadingInteractionConfig();

    const input: AssemblerInput = {
        character,
        history: truncatedHistory,
        preset,
        worldBooks,
        regexes,
        userIdentity,
        appId: "reading",
        appTags,
        coreMemories: formatCoreMemories(coreMemories),
        longTermMemories: formatLongTermMemories(longTermMemories),
        recentBlocks,
        unifiedRecentItems,
        bookTitle: options.bookTitle,
        chapterTitle: options.chapterTitle,
        chapterContent: options.chapterContent,
        annotationHistory: options.annotationHistory,
        chatBilingualInstruction: buildReadingBilingualInstruction(
            readingConfig.bilingualTranslationEnabled === true,
            readingConfig.bilingualTranslationPrompt,
        ),
    };

    return { input, apiConfig, preset };
}

async function callReadingLLM(
    config: ApiConfig,
    preset: PresetConfig | null,
    messages: LLMMessage[],
    characterName: string,
    regexes?: RegexConfig[],
    appTags?: string[],
    userName?: string,
): Promise<string> {
    return sendLLMRequest(
        config,
        preset,
        messages,
        regexes ?? [],
        { characterName, userName },
        { appId: "reading", appTags },
    );
}

// ── Format helpers ──

function formatChapterContent(paragraphs: string[]): string {
    return paragraphs.map((p, i) => `[${i + 1}] ${p}`).join("\n\n");
}

function formatAnnotationHistory(annotations: ReadingAnnotation[]): string {
    if (annotations.length === 0) return "（暫無批註）";
    return annotations.map(a => `[批註:${a.paragraphIndex + 1}] ${a.content}`).join("\n");
}

function formatBatchChapterContent(targets: AnnotationTarget[]): string {
    return targets.map((target, index) => `[${index + 1}] ${target.text}`).join("\n\n");
}

function formatBatchAnnotationHistory(annotations: ReadingAnnotation[], targets: AnnotationTarget[]): string {
    if (annotations.length === 0) return "（暫無批註）";

    const targetIndexMap = new Map<string, number>();
    targets.forEach((target, index) => {
        targetIndexMap.set(`${target.chapterIndex}:${target.paragraphIndex}`, index + 1);
    });

    const lines = annotations.flatMap((annotation) => {
        const relativeIndex = targetIndexMap.get(`${annotation.chapterIndex}:${annotation.paragraphIndex}`);
        if (!relativeIndex) return [];
        return [`第 ${relativeIndex} 段，${annotation.characterName}寫過：${annotation.content}`];
    });

    return lines.length > 0 ? `${lines.join("\n")}\n（以上是已經寫過的，不要重複同樣的內容）` : "（暫無批註）";
}

/** 自己寫的附 ID，可以改、可以刪；別人寫的不給 ID，只能看 */
export function formatAnnotationActionContext(annotations: ReadingAnnotation[], characterId: string): string {
    if (annotations.length === 0) return "（當前範圍暫無批註）";
    const line = (annotation: ReadingAnnotation) => `段落=${annotation.paragraphIndex + 1} | 角色=${annotation.characterName} | 內容=${annotation.content}`;
    const mine = annotations.filter((annotation) => annotation.characterId === characterId);
    const others = annotations.filter((annotation) => annotation.characterId !== characterId);
    return [
        mine.length ? `你寫的（可以修改、刪除）：\n${mine.map((annotation) => `- ID=${annotation.id} | ${line(annotation)}`).join("\n")}` : "",
        others.length ? `別人寫的（只能看，禁止修改或刪除）：\n${others.map((annotation) => `- ${line(annotation)}`).join("\n")}` : "",
    ].filter(Boolean).join("\n");
}

/** 陪讀只能動自己寫的、這次給他看過的批註；新增只限這次給他看的段落 */
export function allowedDiscussActions(
    actions: ReadingDiscussAction[],
    context: Pick<ReadingDiscussContext, "annotations" | "paragraphIndexes">,
    characterId: string,
): ReadingDiscussAction[] {
    const paragraphs = new Set(context.paragraphIndexes);
    const mine = new Set(context.annotations.filter((annotation) => annotation.characterId === characterId).map((annotation) => annotation.id));
    return actions.filter((action) => action.type === "add_annotation" ? paragraphs.has(action.paragraphIndex) : mine.has(action.annotationId));
}

/** 任何以【新增/刪除/修改批註開頭的行都當動作行：認得的就執行，認不得的也不留在聊天泡泡裡。 */
function isDiscussActionLine(line: string): boolean {
    return /^【\s*(?:新增|刪除|修改)批註/.test(line);
}

// 容許全形冒號、等號、「第 3 段」等寫法。
const ADD_ACTION_RE = /^【\s*新增批註\s*(?:段落)?\s*[:：=]?\s*第?\s*(\d+)\s*段?\s*】([\s\S]+)$/;
const DELETE_ACTION_RE = /^【\s*刪除批註\s*(?:ID|id)?\s*[:：=]?\s*([^\s】]+)\s*】\s*$/;
const UPDATE_ACTION_RE = /^【\s*修改批註\s*(?:ID|id)?\s*[:：=]?\s*([^\s】]+)\s*】([\s\S]+)$/;

/** 批註動作各自成一行：寫在話後面、前面有項目符號或粗體、內容換行寫、改用 [批註:N]…[/批註] 的都認得 */
function tidyDiscussActions(text: string): string {
    return text
        .replace(/[\[【]\s*批註\s*[:：]\s*第?\s*(\d+)\s*段?\s*[\]】]([\s\S]*?)[\[【]\s*[/／]\s*批註\s*[\]】]/g, (_all, no: string, body: string) => `\n【新增批註 段落=${no}】${cleanAnnotationText(body).replace(/\s*\n\s*/g, " ")}\n`)
        .replace(/[ \t]*(?:[-•·][ \t]*)?(?:\*\*)?(【\s*(?:新增|刪除|修改)批註[^】\n]*】)(?:\*\*)?/g, "\n$1")
        .replace(/(【\s*(?:新增|修改)批註[^】\n]*】)[ \t]*\n(?=[^\n【])/g, "$1");
}

/** 批註內容：學前文寫的 [角色:名字] 和外層的 ``` 不是內容 */
export function cleanAnnotationText(text: string): string {
    return text.replace(/^\s*[\[【]\s*角色\s*[:：][^\]】\n]*[\]】]\s*/, "").replace(/\s*```\s*$/, "").trim();
}

export function parseReadingDiscussResponse(raw: string): {
    reply: string;
    actions: ReadingDiscussAction[];
} {
    const normalized = tidyDiscussActions(unwrapModelFence(raw.replace(/\r\n/g, "\n"))).trimEnd();
    if (!normalized) return { reply: "", actions: [] };

    const lines = normalized.split("\n");
    const actionLines: string[] = [];
    const replyLines: string[] = [];
    for (const line of lines) {
        const trimmed = line.trim();
        if (isDiscussActionLine(trimmed)) actionLines.push(trimmed);
        else replyLines.push(line);
    }

    if (actionLines.length === 0) return { reply: normalized.trim(), actions: [] };

    const actions: ReadingDiscussAction[] = [];
    for (const line of actionLines) {
        let match = line.match(ADD_ACTION_RE);
        if (match) {
            const paragraphIndex = Number(match[1]) - 1;
            const content = match[2].trim();
            if (Number.isInteger(paragraphIndex) && paragraphIndex >= 0 && content) {
                actions.push({ type: "add_annotation", paragraphIndex, content });
            }
            continue;
        }

        match = line.match(DELETE_ACTION_RE);
        if (match) {
            actions.push({ type: "delete_annotation", annotationId: match[1] });
            continue;
        }

        match = line.match(UPDATE_ACTION_RE);
        if (match) {
            const content = match[2].trim();
            if (content) {
                actions.push({ type: "update_annotation", annotationId: match[1], content });
            }
        }
    }

    const reply = replyLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    return { reply, actions };
}

// ── Public API ──

/** Generate annotations for a chapter. */
export async function generateAnnotations(
    book: Book,
    chapter: BookChapter,
    existingAnnotations: ReadingAnnotation[],
    characterId: string,
): Promise<ReadingAnnotation[]> {
    return generateAnnotationBatch(
        book,
        chapter.title,
        chapter.paragraphs.map((text, paragraphIndex) => ({
            chapterIndex: chapter.index,
            paragraphIndex,
            text,
        })),
        existingAnnotations,
        characterId,
    );
}

export const READING_ANNOTATION_RE = /[\[【]\s*批[註注]\s*[:：]\s*第?\s*(\d+)\s*段?\s*[\]】]([\s\S]*?)(?=[\[【]\s*[/／]?\s*批[註注]|$)/g;

export async function generateAnnotationBatch(
    book: Book,
    batchTitle: string,
    targets: AnnotationTarget[],
    existingAnnotations: ReadingAnnotation[],
    characterId: string,
): Promise<ReadingAnnotation[]> {
    const character = loadCharacters().find(c => c.id === characterId);
    if (!character) throw new Error("角色不存在");
    if (targets.length === 0) return [];

    const resolved = await resolveReadingInput(characterId, ["reading", "annotate"], {
        bookTitle: book.title,
        chapterTitle: batchTitle,
        chapterContent: formatBatchChapterContent(targets),
        annotationHistory: formatBatchAnnotationHistory(existingAnnotations, targets),
    });
    if (!resolved) throw new Error("未找到 API 設定，請在設定中綁定 API");

    const { input, apiConfig, preset } = resolved;
    const llmMessages = assemblePromptPayload(input);
    const responseText = await callReadingLLM(
        apiConfig!,
        preset,
        llmMessages,
        character.name,
        input.regexes,
        input.appTags,
        input.userIdentity?.name,
    );
    if (!responseText) throw new Error("API 返回空內容");
    if (responseText.includes("[無批註]")) return [];

    // Parse [批註:N]...[/批註]；漏寫收尾就到下一則批註為止
    const pattern = READING_ANNOTATION_RE;
    pattern.lastIndex = 0;
    const results: ReadingAnnotation[] = [];
    let match;
    while ((match = pattern.exec(responseText)) !== null) {
        const relativeIndex = parseInt(match[1], 10) - 1;
        const content = cleanAnnotationText(match[2]);
        const target = targets[relativeIndex];
        if (content && target) {
            results.push({
                id: `ra_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                bookId: book.id,
                chapterIndex: target.chapterIndex,
                paragraphIndex: target.paragraphIndex,
                characterId,
                characterName: character.name,
                content,
                createdAt: new Date().toISOString(),
            });
        }
    }
    return results;
}

export async function previewReadingAnnotationPrompt(
    book: Book,
    chapter: BookChapter,
    existingAnnotations: ReadingAnnotation[],
    characterId: string,
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
    const character = loadCharacters().find(c => c.id === characterId);
    if (!character) throw new Error("角色不存在");

    const targets = chapter.paragraphs.map((text, paragraphIndex) => ({
        chapterIndex: chapter.index,
        paragraphIndex,
        text,
    }));
    const resolved = await resolveReadingInput(characterId, ["reading", "annotate"], {
        bookTitle: book.title,
        chapterTitle: chapter.title,
        chapterContent: formatBatchChapterContent(targets),
        annotationHistory: formatBatchAnnotationHistory(existingAnnotations, targets),
    });
    if (!resolved?.apiConfig) throw new Error("未找到 API 設定，請在設定中綁定 API");

    const llmMessages = assemblePromptPayload(resolved.input);
    return {
        messages: previewMessagesForApi(resolved.apiConfig, resolved.preset, llmMessages),
        characterName: `閱讀:${character.name}`,
        model: resolved.apiConfig.defaultModel,
        presetName: resolved.preset?.name ?? "內建預設",
    };
}

export async function previewReadingDiscussPrompt(
    session: ChatSession,
    book: Book,
    context: ReadingDiscussContext,
    characterId: string,
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
    const character = loadCharacters().find(c => c.id === characterId);
    if (!character) throw new Error("角色不存在");

    const history = loadChatMessages(session.id);
    const resolved = await resolveReadingInput(characterId, ["reading", "discuss"], {
        bookTitle: book.title,
        chapterTitle: context.chapterTitle,
        chapterContent: context.chapterContent,
        annotationHistory: formatAnnotationActionContext(context.annotations, characterId),
        history,
    });
    if (!resolved?.apiConfig) throw new Error("未找到 API 設定，請在設定中綁定 API");

    const llmMessages = assemblePromptPayload(resolved.input);
    return {
        messages: previewMessagesForApi(resolved.apiConfig, resolved.preset, llmMessages),
        characterName: `閱讀對話:${character.name}`,
        model: resolved.apiConfig.defaultModel,
        presetName: resolved.preset?.name ?? "內建預設",
    };
}

/** Generate a chat response in reading discuss mode. */
export async function generateReadingChat(
    session: ChatSession,
    book: Book,
    context: ReadingDiscussContext,
    characterId: string,
): Promise<string | null> {
    const character = loadCharacters().find(c => c.id === characterId);
    if (!character) return null;

    const history = loadChatMessages(session.id);

    const resolved = await resolveReadingInput(characterId, ["reading", "discuss"], {
        bookTitle: book.title,
        chapterTitle: context.chapterTitle,
        chapterContent: context.chapterContent,
        annotationHistory: formatAnnotationActionContext(context.annotations, characterId),
        history,
    });
    if (!resolved) throw new Error(NO_API_MESSAGE);

    const { input, apiConfig, preset } = resolved;
    const llmMessages = assemblePromptPayload(input);
    const responseText = await callReadingLLM(
        apiConfig!,
        preset,
        llmMessages,
        character.name,
        input.regexes,
        input.appTags,
        input.userIdentity?.name,
    );
    if (!responseText) throw new Error("這次沒有收到回覆");

    // Return raw text — caller is responsible for parsing and saving (like chat-room's splitAndSaveAIMessages)
    return responseText;
}
