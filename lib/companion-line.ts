// lib/companion-line.ts — 記帳、背單字共用：用角色的對話綁定一次性生成短句，失敗回 null。
import { toneAfter, writtenChinese } from "./tone-rule";
import { PLAIN_TALK_RULE } from "./plain-talk";
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { buildAiSelfIdentityLines, isAiSelfCharacter, resolveAiSelfModelName } from "./real-world/prompt";
import { fillCardNames } from "./user-macro";
import { exampleDialogueSection } from "./example-dialogue";
import { clipText } from "./clip-text";

/** 模型偶爾把短句包在 ``` 裡：只取框裡的字，沒收尾（被截斷）也一樣；沒包框就原樣。 */
export function unwrapCodeFence(text: string): string {
  const fence = text.match(/```[ \t]*(?:[a-z]+[ \t]*(?=\r?\n))?([\s\S]*?)(?:```|$)/i);
  return (fence && fence[1].trim() ? fence[1] : text.replace(/```/g, "")).trim();
}

export async function generateCompanionText(
  characterId: string,
  situation: (userName: string) => string,
  userPrompt: string,
  maxChars: number,
  maxTokens: number,
  /** 額外的背景（現在時間、使用者資料、世界觀）；沒給就不帶 */
  context?: (userName: string) => string,
): Promise<string | null> {
  const character = loadCharacters().find(c => c.id === characterId);
  if (!character) return null;
  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  if (!apiConfig) return null;
  const userName = resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方";
  const system: string[] = [];
  if (isAiSelfCharacter(characterId)) system.push(...buildAiSelfIdentityLines(resolveAiSelfModelName(characterId), userName));
  system.push(
    `你是「${character.name}」。`,
    character.persona ? `人設：\n${fillCardNames(character.persona, character.name, userName)}` : "",
    character.personality ? `性格：\n${fillCardNames(character.personality, character.name, userName)}` : "",
    exampleDialogueSection(character, userName),
    context?.(userName) ?? "",
    situation(userName),
    PLAIN_TALK_RULE,
    `用你自己的口吻，${writtenChinese()}，不超過 ${maxChars} 個字，不要引號、不要動作描寫、不要多餘說明。`,
  );
  try {
    const result = await simpleLLMCall(
      apiConfig,
      [
        { role: "system", content: system.filter(Boolean).join("\n") },
        { role: "user", content: toneAfter(userPrompt) },
      ],
      { temperature: 0.9, max_tokens: maxTokens, label: character.name },
    );
    const text = unwrapCodeFence(result.content?.replace(/\r/g, "") ?? "");
    if (!text) return null;
    return text.length > maxChars ? `${clipText(text, maxChars - 1)}…` : text;
  } catch {
    return null;
  }
}
