// lib/prompt-pack.ts — 送出前整理用的小工具：只看、只改這一包裡 App 自己寫的系統訊息，出廠整行一字不差才動。
import { swapWholeLines } from "./whole-line";

export type Message = { role: string; content: unknown; _debugMeta?: { _fromHistory?: boolean } };
/** user：每輪那行怎麼叫她；也試格式裡的叫法（她沒填名字時，兩邊的代稱不一樣） */
export type Names = { char: string; user: string };
const NO_NAME = ["使用者", "對方", "你", "User"];

/** 這一包裡 App 自己寫的系統訊息；改完放回原本的陣列 */
export function pack(messages: Message[], names: Names) {
  const users = NO_NAME.includes(names.user) ? [names.user, ...NO_NAME.filter(name => name !== names.user)] : [names.user];
  const fill = (text: string, user = names.user) => text.split("{{char}}").join(names.char).split("{{user}}").join(user);
  const own = (m: Message): m is Message & { content: string } => m.role === "system" && typeof m.content === "string" && !m._debugMeta?._fromHistory;
  const each = (change: (text: string) => string) => messages.forEach((m, i) => {
    if (!own(m)) return;
    const next = change(m.content);
    if (next !== m.content) messages[i] = { ...m, content: next };
  });
  const has = (text: string) => users.some(user => { const want = fill(text, user); return messages.some(m => own(m) && m.content.includes(want)); });
  return {
    /** 整包 App 自己寫的字自己改 */
    edit: each,
    /** 這一包真的有送這幾句（內建文風有沒有送，看這個，不看設定） */
    has: (...texts: string[]) => texts.every(has),
    /** 出廠的那一整行還在（她在後面加過字的不算） */
    hasLine: (text: string) => users.some(user => messages.some(m => own(m) && swapWholeLines(m.content, fill(text, user), null) !== m.content)),
    /** 出廠的整行（可以連續幾行）換成 to；null 是整行拿掉。回傳有沒有換到 */
    line(from: string, to: string | null): boolean {
      let hit = false;
      for (const user of users) each(text => { const next = swapWholeLines(text, fill(from, user), to === null ? null : fill(to, user)); hit ||= next !== text; return next; });
      return hit;
    },
    /** App 每輪自己組的那一則（用標題認），換掉裡面的一截。回傳有沒有換到 */
    turn(head: string, from: string, to: string): boolean {
      const want = fill(from), put = fill(to);
      let hit = false;
      each(text => {
        // 標題前面可能還有別的提醒，但不會是整份預設
        if (!text.includes(head) || text.includes("_format>") || !text.includes(want)) return text;
        hit = true;
        return text.split(want).join(put);
      });
      return hit;
    },
  };
}
export type Pack = ReturnType<typeof pack>;
