// 角色槽編號的唯一寫法：本機、發布與大廳要用同一套，否則不同名字的槽會撞在一起。
// 按完整字元截斷，罕用字和表情才不會被切成半個。

export function gameSlotId(value: unknown): string {
  const text = String(value ?? "").replace(/\u0000/g, "").trim();
  return Array.from(text.replace(/[^\p{L}\p{N}_-]/gu, "_")).slice(0, 64).join("");
}
