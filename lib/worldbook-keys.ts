/** 正規式關鍵字用半形逗號分開；括號裡的逗號（{1,3}、[a,b]、(a,b)）是同一把鍵的一部分。括號沒成對就照舊每個逗號都分 */
export function splitRegexKeys(raw: string): string[] {
  const parts = [""];
  let depth = 0;
  let inSet = false; // [ ] 裡面的括號只是字，不算開合
  for (let i = 0; i < raw.length; i += 1) {
    const char = raw[i];
    if (char === "\\") { parts[parts.length - 1] += char + (raw[i += 1] ?? ""); continue; }
    if (inSet) {
      if (char === "]") { inSet = false; depth -= 1; }
      parts[parts.length - 1] += char;
      continue;
    }
    if (char === "[") inSet = true;
    if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) depth -= 1;
    if (depth < 0) break;
    if (char === "," && depth === 0) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return (depth === 0 ? parts : raw.split(",")).map(k => k.trim()).filter(Boolean);
}

/** /規則/旗標（例：/cat/i）：後面至少要有一個旗標；只有前後斜線的照舊當成規則本文 */
export const FLAGGED_REGEX_KEY = /^\/(.+)\/([dgimsuy]+)$/;

/** 從酒館收進來時，多行（m）、句點含換行（s）、完整字元（u）要連旗標一起留著，其餘照原本的寫法只存規則 */
export const keepsRegexFlags = (key: string): boolean => /[msu]/.test(FLAGGED_REGEX_KEY.exec(key)?.[2] ?? "");

/** 單獨一把正規式鍵裡會被當成分隔的逗號改寫成 \x2c，存成一串之後才不會被拆開；次數範圍的逗號不動 */
export const sealRegexCommas = (key: string): string =>
  splitRegexKeys(key).length < 2 ? key : key.replace(/\\,|\\[\s\S]|\{\d+,\d*\}|,/g, part => part === "," || part === "\\," ? "\\x2c" : part);
