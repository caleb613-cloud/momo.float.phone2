// lib/local-data-secrets.ts — 本地資料庫讀出來給角色看的內容，哪些要遮成 ***。只管輸出，存的資料和備份不動。
// 新增會存金鑰、權杖、密碼的欄位時：名字認不出來就加進 SECRET_NAME，並在 tests/memory/local-data-secrets.test.ts 補一筆。

export const SECRET_MASK = "***";

const SECRET_WORDS = "api[_-]?key|token|authorization|auth[_-]?code|password|passwd|secret|cookie|bearer|credential|(?:access|private|owner|service|anon)[_-]?key";
/** 整個名字就是這些才算：包裹的物流金鑰存成 ship24、track17 兩格，資源庫的攤主鑰匙整份就是鑰匙本身 */
const SECRET_EXACT = "ship24|track17|pwd|ai_phone_resource_hub_identity_v1";
const SECRET_NAME = new RegExp(`${SECRET_WORDS}|^(?:${SECRET_EXACT})$`, "i");
/** 請求頭的名字自己取，看不出是不是金鑰：只有這幾個一定不是 */
const PLAIN_HEADER = /^(?:accept|accept-language|accept-encoding|content-type|user-agent|cache-control|origin|referer)$/i;
/** 一整組都是金鑰的：apiKeys: { openai: "…" } */
const SECRET_GROUP = /(?:api[_-]?keys|tokens|secrets|credentials?|passwords|cookies)$/i;
/** 固定參數：名字帶這些字就遮 */
const SECRET_PARAM = /key|auth|sig|pass|token|secret|cookie/i;

/** path 是一路走到這個值的欄位名，最後一個是它自己；陣列的位置不算 */
export function isSecretField(path: readonly string[]): boolean {
  const names = path.filter(name => !/^\d+$/.test(name));
  const name = names.at(-1) ?? "", parent = names.at(-2) ?? "";
  if (SECRET_NAME.test(name)) return true;
  if (SECRET_GROUP.test(parent)) return true;
  if (/^headers$/i.test(parent)) return !PLAIN_HEADER.test(name);
  return /^fixedParams$/i.test(parent) && SECRET_PARAM.test(name);
}

/** 一列一個設定的寫法：{ key: "apiKey", value: "…" }，回傳那個名字 */
export function settingName(row: Record<string, unknown>): string {
  const name = row.key ?? row.name ?? row.id;
  return typeof name === "string" && "value" in row ? name : "";
}

const holds = (value: string) => value.trim() !== "" && !/^\{\{.*\}\}$/.test(value.trim());

/** 文字裡夾著的 JSON 或程式："api_key": "……"，引號可能多一層反斜線 */
const QUOTED = new RegExp(`((\\\\*["'])[\\w-]*(?:${SECRET_WORDS})[\\w-]*\\2\\s*:\\s*(\\\\*["']))((?:(?!\\\\*["']).)*)(\\3)`, "gi");
const QUOTED_EXACT = new RegExp(`((\\\\*["'])(?:${SECRET_EXACT})\\2\\s*:\\s*(\\\\*["']))((?:(?!\\\\*["']).)*)(\\3)`, "gi");
/** 網址的參數和帳密 */
const QUERY = /([?&][\w.-]*(?:key|token|secret|password|auth|sig)[\w.-]*=)([^&#\s"'\\]+)/gi;
const USERINFO = /(\bhttps?:\/\/[^\s/:@"']*:)([^\s/@"']+)(@)/gi;
/** 沒有名字提示，但長相就是金鑰的 */
const SHAPED = /\b(?:sk-[\w-]{20,}|gh[pousr]_\w{30,}|github_pat_\w{30,}|AIza[\w-]{30,}|sb[p]_\w{20,}|sb_secret_[\w-]{16,}|wc_live_\w{12,}|xox[abprs]-[\w-]{16,}|CWA-[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}|eyJ[\w-]{16,}\.[\w-]{16,}\.[\w-]{16,})/g;

/** 文字裡的金鑰只遮那一段，前後照舊 */
export function maskSecretText(text: string): string {
  const swap = (whole: string, before: string, _quote: string, _open: string, value: string, after: string) => holds(value) ? `${before}${SECRET_MASK}${after}` : whole;
  return text
    .replace(QUOTED, swap)
    .replace(QUOTED_EXACT, swap)
    .replace(QUERY, (whole, before: string, value: string) => holds(value) ? `${before}${SECRET_MASK}` : whole)
    .replace(USERINFO, (_whole, before: string, _value: string, after: string) => `${before}${SECRET_MASK}${after}`)
    .replace(SHAPED, SECRET_MASK);
}
