/** 正規式關鍵字用半形逗號分開；括號裡的逗號（{1,3}、[a,b]、(a,b)）是同一把鍵的一部分。括號沒成對就照舊每個逗號都分 */
export function splitRegexKeys(raw: string): string[] {
  const parts = [""];
  let depth = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const char = raw[i];
    if (char === "\\") { parts[parts.length - 1] += char + (raw[i += 1] ?? ""); continue; }
    if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) depth -= 1;
    if (depth < 0) break;
    if (char === "," && depth === 0) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return (depth === 0 ? parts : raw.split(",")).map(k => k.trim()).filter(Boolean);
}

/** 酒館的 /規則/旗標：只有多行（m）、句點含換行（s）要連旗標一起留著，其餘照原本的寫法 */
export const FLAGGED_REGEX_KEY = /^\/(.+)\/(?=[a-z]*[ms])([dgimsuy]+)$/;
