// lib/voice-books.ts — 「只限語音」的世界書，跟打字的回覆同一次送出時（群聊、他主動傳、微信）：另外放一段，註明只用在語音條。
// 不多打 API。通話、聊天室裡重說語音條那次整段都是要唸的，照一般世界書的位置放，不走這裡。
import type { Character } from "./character-types";
import type { ChatMessage } from "./chat-storage";
import type { WorldBookConfig, WorldBookScene } from "./settings-types";
import { buildWorldBookScan, entryFires } from "./llm-prompt-assembler";
import { MacroEngine } from "./macro-engine";
import { filterActiveWorldBooks } from "./worldbook-groups";
import { entryInScenes, isVoiceOnlyEntry } from "./worldbook-scenes";
import { VOICE_BOOK_LENGTH_RULE } from "./voice-book-rule";

const HEAD = "### 語音條怎麼說（世界書）";
/** 組好的提示詞裡單獨的那一則（送去雲端的要拿掉，那邊沒有人替它拿掉標記） */
export const isVoiceBookNote = (message: { content?: unknown }): boolean => typeof message.content === "string" && message.content.startsWith(HEAD);

type Owner = { character: Character; worldBooks?: WorldBookConfig[] };
export function buildVoiceBookNote(owners: readonly Owner[], options: {
    place: Extract<WorldBookScene, "private" | "proactive" | "group">; history: ChatMessage[]; userName?: string;
    activation?: string; cross?: string; /** 群聊：寫明是誰的 */ named?: boolean;
}): string {
    const picked = new Map<string, string[]>();
    for (const { character, worldBooks } of owners) {
        const user = options.userName || "User";
        const { context, scoped } = buildWorldBookScan({ worldBookActivationContext: options.activation, worldBookCrossAppContext: options.cross }, options.history.filter(item => !item.isRetracted), { char: character.name, user });
        const engine = new MacroEngine(character.name, user);
        const entries = filterActiveWorldBooks(worldBooks ?? []).flatMap(book => book.entries ?? [])
            .filter(entry => !entry.disable && isVoiceOnlyEntry(entry) && entryInScenes(entry, [options.place, "voice"]) && entryFires(entry, context, scoped))
            .sort((a, b) => (a.insertion_order ?? 50) - (b.insertion_order ?? 50));
        for (const entry of entries) {
            const text = engine.expand(entry.content ?? "").trim();
            const names = picked.get(text) ?? [];
            if (text && !names.includes(character.name)) picked.set(text, [...names, character.name]);
        }
    }
    if (!picked.size) return "";
    return [
        HEAD,
        "- 下面這些只用在你這次真的傳出去的語音條，決定那條怎麼說、怎麼唸。禁止因此改變打字訊息的用字、語氣和則數，也禁止為了用上它特地傳語音。",
        "- 下面教的聲音和停頓標記只能寫在語音條裡，禁止寫進打字訊息、內心或狀態列。同一個地方只標一次，禁止兩種寫法一起用。",
        `- ${VOICE_BOOK_LENGTH_RULE}`,
        ...[...picked].map(([text, names]) => `<worldInfo${options.named ? ` name="${names.join("、")}"` : ""}>\n${text}\n</worldInfo>`),
    ].join("\n");
}
