// lib/sticker-rule.ts — 角色什麼時候會用表情包、清單怎麼寫、名字看不看得出意思。
// 每輪跟著「這一輪照做」送，不看預設：改過聊天格式、存著舊預設的人也收得到。沒指派表情包時整句不出現。

const WHEN = "平常聊天就能用，不是特別場合才發。照個性和當下氣氛，適合時可以自然發一張，可以只發圖不配字；不是每輪都要發，剛發過就先不要，個性不會用的人就不用。對方難過、吵架、認真談事時，禁止拿表情包來敷衍。";

/** 清單：名字裡自己有逗號頓號時用引號包起來，才分得清是一個還是兩個 */
export function listStickerNames(names: readonly string[]): string {
  const clean = [...new Set(names.map(name => name.trim()).filter(Boolean))];
  return clean.some(name => /[，,、]/.test(name)) ? clean.map(name => `「${name}」`).join("") : clean.join("，");
}

/** alreadySent：這次送出去的提示詞；格式說明被她改掉、清單不在裡面時才補清單 */
export function privateStickerRule(names: readonly string[], alreadySent: (list: string) => boolean): string {
  const list = listStickerNames(names);
  return list ? `- 你有自己的表情包：單獨一則寫 [表情包:名稱]，名稱照清單一字不差。${WHEN}${alreadySent(list) ? "" : `清單：${list}。`}` : "";
}

export function groupStickerRule(members: ReadonlyArray<{ name: string; stickers: readonly string[] }>, alreadySent: (text: string) => boolean): string {
  const rows = members.map(({ name, stickers }) => ({ name, list: listStickerNames(stickers) })).filter(({ list }) => list);
  if (!rows.length) return "";
  const missing = rows.filter(({ name, list }) => !alreadySent(`${name}：${list}`));
  return `- ${rows.map(({ name }) => name).join("、")}有自己的表情包：在自己的 [角色名]: 底下單獨一則寫 [表情包:名稱]，只用自己名下的，名稱照清單一字不差。${WHEN}${missing.length ? `清單：${missing.map(({ name, list }) => `${name}：${list}`).join("；")}。` : ""}`;
}

/** 相機、截圖、下載和編號的預設檔名：後面只跟著數字符號也算 */
const DEFAULT_NAME = /^(?:img|image|images|dsc[fn]?|pxl|mvimg|photo|photos|pic|picture|screenshot|screen ?shot|snapshot|sticker|stickers|emoji|emote|download|unnamed|untitled|unknown|file|temp|tmp|copy|mmexport|wx|wechat|line|fb|received|telegram|tg|signal|whatsapp|gif|圖片|圖|照片|相片|貼圖|表情|表情包|截圖|截屏|螢幕截圖|螢幕快照|螢幕擷取畫面|下載|未命名|無標題|微信圖片|微信截圖)[\s_\-—.,()（）\[\]#~]*(?:\d[\d\s_\-—.,:()（）\[\]at]*)?$/i;

/** 名字像檔名、編號或亂碼：角色看不出是什麼圖，就不知道什麼時候用 */
export function isUnclearStickerName(raw: string, toTraditional: (text: string) => string = text => text): boolean {
  const name = toTraditional(raw.normalize("NFKC")).trim();
  // 括號沒成對的，他寫出來會在中間斷掉
  if (!name || name.includes("\uFFFD") || /[[\]]/.test(name.replace(/\[[^[\]]*\]/g, ""))) return true;
  const base = name.replace(/\.(?:png|jpe?g|gif|webp|bmp|heic|avif)$/i, "");
  if (base !== name || DEFAULT_NAME.test(base)) return true;
  if (/[\p{Extended_Pictographic}]/u.test(base)) return false;
  // 只有數字符號；或整串英數夾雜、沒有空格分字的長編號。中文、日文、韓文和一般英文單字都算看得懂
  if (!/\p{L}/u.test(base)) return !/[!?~]/.test(base);
  if (!/^[\w\-.~%+=@]+$/.test(base)) return false;
  const digits = (base.match(/\d/g) ?? []).length;
  return base.length >= 8 && (digits >= 6 || digits > (base.match(/[a-z]/gi) ?? []).length) || /^[0-9a-f]{8,}(?:-[0-9a-f]{4,})*$/i.test(base) && digits > 0;
}
