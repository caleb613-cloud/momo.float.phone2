// 角色卡的「示例對話」：只當語氣參考。只放進他自己開口的提示詞，不進記憶、總結、搜尋，也不拿去比對世界書關鍵字。
import type { Character } from "./character-types";
import { fillCardNames } from "./user-macro";

type Card = Pick<Character, "name" | "exampleDialogue">;

/** 沒填就是空字串，提示詞跟沒有這一欄時一樣。userName 沒給時名字留給組裝器換。 */
export function exampleDialogueSection(character: Card, userName?: string): string {
  const text = character.exampleDialogue?.trim();
  if (!text) return "";
  return [
    "<example_dialogue>",
    `這是${character.name}的語氣參考，只學用詞、句長和停頓。禁止照抄裡面的句子，禁止當成發生過的事，禁止沿用裡面的情節。`,
    userName === undefined ? text : fillCardNames(text, character.name, userName),
    "</example_dialogue>",
  ].join("\n");
}

/** 自己的欄位，或外部角色卡的 mes_example（<START> 是分段記號，換成空行）；沒有就不帶欄位，覆蓋匯入時不會洗掉原有的。 */
export function exampleDialogueField(src: Record<string, unknown>): Pick<Character, "exampleDialogue"> {
  const raw = [src.exampleDialogue, src.mes_example].find(value => typeof value === "string" && value.trim());
  const text = typeof raw === "string" ? raw.replace(/\r\n/g, "\n").replace(/\s*<START>\s*/gi, "\n\n").trim() : "";
  return text ? { exampleDialogue: text } : {};
}
