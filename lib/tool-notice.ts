// lib/tool-notice.ts — 動作做完，聊天室那一行灰字怎麼寫。
// 工具的 error 是寫給模型看的（搜尋引擎、HTTP 代碼、要他怎麼說），不能直接給她看；要她處理的（金鑰、額度、連線）才寫明該做什麼。
import type { ToolResult } from "./tool-executor";

/** 只是去查資料，沒有動到她的東西：查的時候寫「正在查…」，查完就收掉，沒查到才留一句 */
export const isLookupTool = (name: string): boolean => name === "網頁搜尋" || name === "檢視網頁";
export const LOOKING_UP = "正在查…";

/** 開始做的那一行。say：照舊留在聊天裡的；looking：只在查的時候顯示 */
export function announceTools(callbacks: { onToolNotice?: (notice: string) => void; onLookup?: () => void } | undefined, names: readonly string[], say: (names: string[]) => string): void {
  const rest = names.filter(name => !isLookupTool(name));
  if (rest.length) callbacks?.onToolNotice?.(say(rest));
  if (rest.length < names.length) callbacks?.onLookup?.();
}

/** 寫給模型的話、網址、代碼、程式錯誤 */
const FOR_MODEL = /HTTP\s*\d|https?:\/\/|請誠實|誠實告訴|禁止|不要(?:編造|假裝|重試)|使用者|對方貼|JSON|schema|參數|缺少有效|[a-z]+Error\b|\bundefined\b|\bnull\b|\b[a-z]+(?:_[a-z]+)+\b|\b(?:query|url|path|content|handler|toolName|noteId|playlistId|songId|intent|title)\b/i;

/** 她自己要處理的；不是就回空 */
function needsHer(raw: string): string {
  if (/(?:沒有?|還沒|尚未|未)(?:填|設定)[^。；，]*(?:金鑰|Key|授權)|(?:缺少|沒有)[^。；，]{0,8}(?:金鑰|API ?Key|授權碼)/i.test(raw)) return "還沒填金鑰，到設定填好再試";
  if (/HTTP\s*401\b|(?:invalid|incorrect|unauthorized)[^。；]{0,20}(?:api ?key|token)|(?:金鑰|授權碼|憑證)[^。；，]{0,6}(?:不對|錯誤|無效|失效|過期)/i.test(raw)) return "金鑰不對或過期了，到設定檢查";
  if (/HTTP\s*402\b|insufficient[_ ]quota|(?:額度|餘額)[^。；，]{0,6}(?:用完|不足|不夠)/i.test(raw)) return "額度用完了";
  if (/HTTP\s*429\b|too many requests|rate limit|太頻繁/i.test(raw)) return "太頻繁了，晚點再試";
  if (/failed to fetch|network ?error|load failed|timed? ?out|逾時|連不上|沒有網路/i.test(raw)) return "連不上，晚點再試";
  return "";
}

/** 失敗的原因給她看的寫法：本來就是寫給她看的短句照用，其他換成白話 */
export function plainToolFailure(name: string, raw: string | undefined): string {
  const text = (raw ?? "").trim();
  // 免費搜尋和看網頁被擋，她處理不了，不寫是誰擋的
  if (name === "網頁搜尋") return /連不上|failed to fetch|沒有網路/i.test(text) && !/HTTP/.test(text) ? "連不上，晚點再試" : "沒查到";
  if (name === "檢視網頁") return "打不開那個網頁";
  const hers = needsHer(text);
  if (hers) return hers;
  return text && text.length <= 60 && !FOR_MODEL.test(text) ? text.replace(/。$/, "") : "沒有成功";
}

/** 這一筆的灰字；userNotice 明確給空字串的不寫 */
export function toolNotice(result: ToolResult): string {
  const { name, success, error, userNotice } = result;
  if (userNotice === "") return "";
  if (isLookupTool(name)) return success ? "" : plainToolFailure(name, error || userNotice);
  if (success) return userNotice || `✓ ${name} 執行成功`;
  if (userNotice && !FOR_MODEL.test(userNotice)) return userNotice;
  return `✗ ${name}：${plainToolFailure(name, error || userNotice)}`;
}

export const toolNotices = (results: readonly ToolResult[]): string => results.map(toolNotice).filter(Boolean).join("；");

/** 執行到一半整個壞掉的那一行 */
export const toolCrashNotice = (error: unknown): string => `⚠️ 動作沒有完成：${plainToolFailure("", error instanceof Error ? error.message : String(error))}`;
