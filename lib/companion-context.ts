// lib/companion-context.ts — 專注、背單字的短句共用：現在時間、使用者資料、世界觀設定，各自簡短；沒設定的不寫。
import { loadCharacters } from "./character-storage";
import { buildCharacterTimeContext } from "./character-time";
import { formatUserIdentityLines } from "./app-character-context";
import { isAiSelfCharacter, buildRealWorldPromptParts } from "./real-world/prompt";
import { isMoneyLine } from "./real-world/money";
import { buildRelationshipLine, worldNoteLine } from "./real-world/relationship";
import { resolvePromptTimeAware } from "./prompt-time";
import { resolveUserIdentity } from "./settings-storage";

const PROFILE_MAX = 200;

export function buildCompanionContext(characterId: string, userName: string, now: Date = new Date()): string {
  const character = loadCharacters().find(c => c.id === characterId);
  // 關掉「時間感知」就不送時間，跟聊天一致
  const lines = resolvePromptTimeAware() ? [buildCharacterTimeContext(character?.timeZone, now).timeContext] : [];
  // 名字前面已經寫過，這裡只補名字以外的
  const profile = formatUserIdentityLines(resolveUserIdentity(characterId, "chat"), userName).slice(1)
    .filter(line => line !== "性別：保密").join("；");
  if (profile) lines.push(`${userName}的資料：${profile.length > PROFILE_MAX ? `${profile.slice(0, PROFILE_MAX - 1)}…` : profile}`);
  try {
    // 本體角色的身分說明由呼叫端先放了，這裡只補關係；給不給真錢跟一句陪伴的話無關，不帶
    const world = isAiSelfCharacter(characterId)
      ? [worldNoteLine(characterId, character?.name ?? "", userName), buildRelationshipLine(characterId, userName)]
      : buildRealWorldPromptParts({ characterId, characterName: character?.name ?? "", userName }).stable
        .filter(line => !isMoneyLine(line));
    lines.push(...world.filter(Boolean));
  } catch { /* 讀不到設定不擋生成 */ }
  return lines.join("\n");
}
