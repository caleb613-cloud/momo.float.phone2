// lib/memory-people.ts — 寫記憶的五條路（長期、核心、常駐認知含側寫、事件盒、消化）都由程式寫明「我」是誰、「對方」叫什麼，
// 不靠預設提示詞，自己改過提示詞的人也有。聊天用的 WHO_DOES_WHAT_RULE 准許照習俗判斷，不拿來寫記憶。
import { resolveUserIdentity } from "./settings-storage";

/** 這個角色對應的使用者身分叫什麼；沒設就是「使用者」 */
export const memoryUserName = (characterId: string): string => resolveUserIdentity(characterId, "chat")?.name?.trim() || "使用者";

/** first 長期、事件盒、消化；core 核心；cognition 常駐認知和側寫 */
export type MemoryVoice = "first" | "core" | "cognition";

export function memoryPeopleSection(char: string, user: string, voice: MemoryVoice): string {
  const voiceRule = voice === "core"
    ? `這次用第三人稱寫：材料裡的「我」寫成${char}，使用者寫成${user}。禁止寫「我」。`
    : voice === "cognition"
      ? `提到使用者一律寫${user}；self_view、my_craft 用「我」寫。每一塊的「我」都只能指${char}。`
      : `這次用第一人稱寫：「我」只能指${char}，提到使用者寫${user}。`;
  return `

【記憶裡的人】
- 材料和規則裡的「我」都是${char}；「對方」是使用者${user === "使用者" ? "（還沒設名字，就寫「使用者」）" : `，名字是${user}`}。
- ${voiceRule}
- 約定、送禮、婚禮、接送、請客、照顧、道歉這類有兩個人的事，要寫出名字和誰對誰做。禁止只寫他、她、某人，禁止省略主詞；把舊的內容改寫時，禁止把兩個人對調。
- 看不出是誰做的，禁止自己猜或照習俗補，只記看得出來的部分。
- 有第三個人、或在群聊裡的事，各寫各的名字，禁止用「對方」指第三個人。`;
}
