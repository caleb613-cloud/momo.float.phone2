// 聊天格式的開頭標籤和結尾標籤分別寫在兩條預設條目裡：只關掉其中一條時，送出前把標籤配成一對。

const PAIRS = [
  { tag: "chat_output_format", format: "chat_output_format", actions: "chat_optional_actions" },
  { tag: "group_chat_format", format: "group_chat_format", actions: "group_chat_optional_actions" },
];

/** isOn：這一條現在有沒有開。兩條都開著、或內容自己已經成對，照原樣 */
export function pairFormatTag(identifier: string, content: string, isOn: (identifier: string) => boolean): string {
  const pair = PAIRS.find(item => item.format === identifier || item.actions === identifier);
  if (!pair) return content;
  const open = `<${pair.tag}>`, close = `</${pair.tag}>`;
  const opened = content.includes(open), closed = content.includes(close);
  if (identifier === pair.format && opened && !closed && !isOn(pair.actions)) return `${content.trimEnd()}\n${close}`;
  if (identifier === pair.actions && closed && !opened && !isOn(pair.format)) return content.replace(close, "").trimEnd();
  return content;
}
