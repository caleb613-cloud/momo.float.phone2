// lib/reply-projection.ts — 聊天室把存好的一批回覆排成畫面上的泡泡：套顯示規則、補救以前漏解析的語音條。
// 還在一則則出現、或只存了一部分的那批，只畫已經存進去的，不從原文補；補出來的語音（編號帶 __display_）音訊記在原本那則上。
import type { ChatMessage } from "./chat-storage";
import { splitBilingualText } from "./bilingual-text";
import { parseAIResponse, type ParsedMessagePart } from "./rich-message-parser";
import { stripVoiceTone } from "./voice-tone";

export type RenderChatMessage = ChatMessage & {
    displayProjected?: boolean;
    displaySourceId?: string;
    /** 已存的語音條「轉文字」要顯示的字（套過顯示規則）；合成和重播一律看 mediaData.label */
    displayVoiceText?: string;
};

// 接受繁／簡／混合寫法與半形／全形括號。只用來決定「要不要重解析」，不直接決定渲染。
const VOICE_TAG_RE = /[\[［]\s*(?:語音條|语音条|語音条)\s*[：:]/;
/** 原文有語音條標籤，存下來的那批卻一條語音都沒有 */
export function hasUnparsedVoiceTag(raw: string, batch: readonly ChatMessage[]): boolean {
    return VOICE_TAG_RE.test(raw) && !batch.some(message => message.mediaType === "audio");
}

/** 存下來的都對得上原文，只是還少幾則（停在一半、剛重開還沒補、只載入一部分、她刪掉的）：不是解析漏掉 */
export function isPartlyStored(raw: string, batch: readonly ChatMessage[]): boolean {
    const stored = batch.filter(message => message.mediaType || message.content.trim());
    return [true, false].some(splitLines => {
        const { parts } = parseAIResponse(raw, [], { splitLines });
        let at = 0, missing = false;
        for (const part of parts) {
            const item = stored[at];
            const same = item && (item.mediaType || part.mediaType
                ? item.mediaType === part.mediaType || (!!item.mediaType && item.mediaType !== "audio" && !!part.mediaType && part.mediaType !== "audio")
                : item.content.trim() === part.content.trim());
            if (same) at += 1;
            else if (part.mediaType === "audio" || (!part.mediaType && part.content.trim())) missing = true;
        }
        return missing && at === stored.length;
    });
}

const spokenOf = (label: string | undefined): string => (label && (splitBilingualText(label)?.original || label)) || "";

type Rules = {
    renderDisplayText: (text: string, placement: 1 | 2 | 5 | 6, isOffline?: boolean) => string;
    normalizeDisplayParts: (parts: ParsedMessagePart[]) => ParsedMessagePart[];
};
export type ProjectionCache = Map<string, Rules & { batch: ChatMessage[]; live: boolean; out: RenderChatMessage[] }>;

/**
 * 每批的結果按批快取：批內訊息物件、顯示規則、是不是還在出現都沒變就沿用上次的物件，
 * 不再每次重跑正則與解析，泡泡也就不會因為拿到新物件而整串重畫。
 */
export function projectReplies(messages: readonly ChatMessage[], options: Rules & {
    previous: ProjectionCache;
    /** 還在一則則出現的那幾批 */
    live: ReadonlySet<string>;
    /** 狀態、內心這類面板掛得上去的 */
    carriesPanel: (part: { content?: string; mediaType?: ChatMessage["mediaType"] }) => boolean;
}): { projected: RenderChatMessage[]; cache: ProjectionCache } {
    const { renderDisplayText, normalizeDisplayParts, previous, carriesPanel } = options;
    const cache: ProjectionCache = new Map();
    const keyOf = (msg: ChatMessage) => msg.role === "assistant" && msg.responseBatchId && msg.rawResponseText?.trim()
        ? `${msg.responseRoundId || ""}\x1f${msg.responseBatchId}\x1f${msg.rawResponseText}` : "";
    const batches = new Map<string, ChatMessage[]>();
    for (const msg of messages) {
        const key = keyOf(msg);
        if (!key) continue;
        const batch = batches.get(key);
        if (batch) batch.push(msg); else batches.set(key, [msg]);
    }

    const projected: RenderChatMessage[] = [];
    const consumed = new Set<string>();
    for (const msg of messages) {
        const batchKey = keyOf(msg);
        // 顯示層兜底：沒有批次資訊的助理純文字訊息，若內容含語音條標籤，
        // 用自身 content 當 raw 走同一條重解析投影（舊資料／解析旁路的修復）。
        let batch: ChatMessage[], raw: string;
        if (batchKey) {
            if (consumed.has(batchKey)) continue;
            consumed.add(batchKey);
            batch = batches.get(batchKey) ?? [msg];
            raw = batch[0].rawResponseText!.trim();
        } else if (msg.role === "assistant" && !msg.mediaType && hasUnparsedVoiceTag(msg.content, [msg])) {
            batch = [msg];
            raw = msg.content.trim();
        } else {
            projected.push(msg);
            continue;
        }
        const cacheKey = batchKey || `\x1e${msg.id}`;
        const live = !!msg.responseBatchId && options.live.has(msg.responseBatchId);
        const cached = previous.get(cacheKey);
        if (cached && cached.live === live
            && cached.renderDisplayText === renderDisplayText
            && cached.normalizeDisplayParts === normalizeDisplayParts
            && cached.batch.length === batch.length
            && cached.batch.every((item, i) => item === batch[i])) {
            cache.set(cacheKey, cached);
            projected.push(...cached.out);
            continue;
        }
        const out = live ? batch : projectBatch(batch, raw, renderDisplayText, normalizeDisplayParts, carriesPanel);
        cache.set(cacheKey, { batch, live, renderDisplayText, normalizeDisplayParts, out });
        projected.push(...out);
    }
    return { projected, cache };
}

function projectBatch(batch: ChatMessage[], raw: string, renderDisplayText: Rules["renderDisplayText"], normalizeDisplayParts: Rules["normalizeDisplayParts"], carriesPanel: (part: ParsedMessagePart) => boolean): RenderChatMessage[] {
    const displayRaw = renderDisplayText(raw, 2, false);
    // displayRaw 不變時照舊原樣顯示；但若原文含未被解析的語音條標籤，
    // 仍要走重解析——否則已落庫為純文字的 [語音條:...] 會永遠以原文顯示。
    if (displayRaw === raw && !hasUnparsedVoiceTag(displayRaw, batch)) return batch;
    if (isPartlyStored(raw, batch)) return batch;
    // 新訊息存的時候單換行已經拆成好幾則，舊訊息沒有：照這一輪實際存了幾則決定，舊的不會突然變樣
    const whole = parseAIResponse(displayRaw, []);
    const parsed = batch.length > whole.parts.length ? parseAIResponse(displayRaw, [], { splitLines: true }) : whole;
    const parts = normalizeDisplayParts(parsed.parts);
    // 語音條對語音條、其他對其他：顯示規則拿掉一則時，語音條才不會換了編號（播到一半會斷、再播會再扣一次）
    const voices = batch.filter(message => message.mediaType === "audio");
    const aligned = voices.length === 0 || parts.every((part, index) => index >= batch.length || (part.mediaType === "audio") === (batch[index].mediaType === "audio"));
    const others = batch.filter(message => message.mediaType !== "audio");
    const slots = parts.map((part, index) => aligned ? batch[index] : part.mediaType === "audio" ? voices.shift() : others.shift());
    // 面板投影到第一條能顯示它的訊息上（拍一拍/通話留痕是系統小字，沒有面板入口）
    const displayMetaIdx = parts.findIndex(carriesPanel);
    const storedMeta = batch.find(m => m.statusPanel || m.innerMonologue || m.reasoningText || (m.stateValues && m.stateValues.length > 0));
    const out: RenderChatMessage[] = [];
    let metaProjected = false;
    parts.forEach((part, index) => {
        const base = slots[index] ?? batch[Math.min(index, batch.length - 1)];
        const isMetaSlot = index === displayMetaIdx;
        const statusPanel = isMetaSlot ? (parsed.statusPanel || storedMeta?.statusPanel) : undefined;
        // 面板從 storedMeta 挪到了別的槽位，戳要跟著面板走：光靠 ...base 展開會取到
        // 槽位那條訊息的戳（多半是空的），投影後狀態列就退回原生渲染了。
        const statusRegionMode = isMetaSlot && statusPanel ? (storedMeta?.statusRegionMode ?? base.statusRegionMode) : undefined;
        const innerMonologue = isMetaSlot ? (parsed.innerMonologue || storedMeta?.innerMonologue) : undefined;
        const reasoningText = isMetaSlot ? storedMeta?.reasoningText : undefined;
        const stateValues = isMetaSlot ? storedMeta?.stateValues : undefined;
        if (isMetaSlot && (statusPanel || innerMonologue || reasoningText || (stateValues && stateValues.length > 0))) metaProjected = true;
        out.push({
            ...base,
            id: slots[index]?.id ?? `${batch[0].id}__display_${index}`,
            content: part.content,
            mediaType: part.mediaType,
            ...(part.mediaType === "audio" ? voiceSlot(part, slots[index], base, batch[0], renderDisplayText) : { mediaData: part.mediaData }),
            statusPanel,
            statusRegionMode,
            innerMonologue,
            reasoningText,
            stateValues,
            freshStateValues: isMetaSlot ? storedMeta?.freshStateValues : undefined,
            displayProjected: true,
            displaySourceId: base.id,
        });
    });
    // 投影后沒有任何訊息馱面板（比如整段只剩拍一拍/通話留痕）→ 補一條空投影訊息
    if (!metaProjected && storedMeta) out.push({
        ...storedMeta,
        id: `${batch[0].id}__display_meta`,
        content: "",
        mediaType: undefined,
        mediaData: undefined,
        displayProjected: true,
        displaySourceId: storedMeta.id,
    });
    return out;
}

/** 語音條要播的字和音訊。已經存成語音的照存的字（改過的也存在那裡）；補救出來的照原文，音訊找之前記下的 */
function voiceSlot(part: ParsedMessagePart, slot: ChatMessage | undefined, base: ChatMessage, first: ChatMessage, renderDisplayText: Rules["renderDisplayText"]): Pick<RenderChatMessage, "mediaUrl" | "mediaData" | "displayVoiceText"> {
    const spoken = spokenOf(part.mediaData?.label);
    if (slot?.mediaType === "audio") {
        const made = slot.mediaData?.synthesizedFromText, stored = slot.mediaData?.label;
        // 以前照原文的字合成過、現在存的字對不上：留著那句，不再扣一次
        const keepOld = !!slot.mediaUrl && !!made && made === spoken && stripVoiceTone(made) !== spokenOf(stored);
        const label = keepOld ? part.mediaData?.label : stored ?? part.mediaData?.label;
        return { mediaUrl: slot.mediaUrl, mediaData: { ...part.mediaData, ...slot.mediaData, label }, displayVoiceText: keepOld ? label : renderDisplayText(label ?? "", 2, false) };
    }
    const holder = slot ?? first, saved = holder.mediaData?.rescuedVoices?.[spoken];
    // 以前補救的直接記在那一則上，一樣拿來用
    const own = slot?.mediaUrl && slot.mediaData?.synthesizedFromText ? { mediaUrl: slot.mediaUrl, synthesizedFromText: slot.mediaData.synthesizedFromText } : undefined;
    const { rescuedVoices: _kept, synthesizedFromText: _made, ...rest } = base.mediaData ?? {};
    void _kept; void _made;
    const audio = saved ? { mediaUrl: saved, synthesizedFromText: spoken } : own;
    return { mediaUrl: audio?.mediaUrl, mediaData: { ...rest, ...part.mediaData, ...(audio ? { synthesizedFromText: audio.synthesizedFromText } : {}) } };
}
