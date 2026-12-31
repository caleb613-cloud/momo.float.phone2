// lib/prompt-once-more.ts — 漫卷、日記、在場、朋友圈、查手機、通話送出前的整理：同一件事整包只講一次，打架的留一邊。
// 出廠的整行一字不差才動，改過的原樣送；要靠別句蓋過的，別句真的在這一包才拿掉。輸出格式、欄位名、存著的預設都不動。
import { pack, type Message, type Names, type Pack } from "./prompt-pack";

function tidyVn(p: Pack): void {
  // 沒有場景、立繪時，怎麼寫 bg、sprite 的規則不送，就不用再說「下面那條不適用」
  for (const [head, rule, more] of [
    ["【可用場景】目前沒有場景，bg 一律不要寫", "- bg：場景名，必須從【可用場景】中選擇；每輪回覆的第一個 <scene> 必須寫明 bg，後續幀不寫則沿用", ""],
    ["【可用立繪】目前沒有立繪，sprite 一律不要寫", "- sprite：立繪名，必須從【可用立繪】中選擇；每輪回覆的第一個 <scene> 必須寫明 sprite，後續幀不寫則沿用", "- 有可用立繪時，情緒變化就切換 sprite，從【可用立繪】中選擇合適的表情"],
  ]) {
    const none = `${head}（下面要求寫明 ${head.includes("bg") ? "bg" : "sprite"} 的規則這次不適用）`;
    if (p.hasLine(none) && p.line(rule, null)) { p.line(none, head); if (more) p.line(more, null); }
    else if (more && p.hasLine(rule)) p.line(more, "- 有可用立繪時，情緒變化就切換 sprite，選合適的表情");
  }
  p.line("- **只有對白需要雙語**：只有對白需要判斷是否雙語，旁白、動作、環境描寫一律正常輸出，不要新增譯文，只有角色名|\"臺詞\"裡的臺詞部分允許使用雙語格式", "- **只有對白需要雙語**：旁白、動作、環境描寫一律正常輸出，不要新增譯文，只有角色名|\"臺詞\"裡的臺詞部分允許使用雙語格式");
}

function tidyDiary(p: Pack): void {
  if (p.hasLine("- 只輸出 JSON，不要輸出 Markdown、解釋、程式碼區塊、動作標籤或閒聊內容"))
    p.line("- 可以保留猶豫、改口、劃掉重寫的感覺，但不要把格式寫成 Markdown。", "- 可以保留猶豫、改口、劃掉重寫的感覺。");
}

const EMOJI = "- 如需表情，直接輸出真實 emoji 字元，如 😂、😏；禁止使用 [摳鼻]、[吃瓜]、[捂臉] 這類方括號表情。";
const SPARINGLY = "- 只在有合理理由時才發，不要刻意";

function tidyMoments(p: Pack): void {
  // 發文：從最近的生活和心情取材，三處併成兩處
  if (p.hasLine("- 從最近真實生活/日程/心情取材，落於實際，別假大空。") && p.has("- 文案像隨手一發，可以喪、可以皮、可以炫、可以陰陽，貼合{{char}}此刻真實心情和性格。"))
    p.line("結合你的性格、最近的心情和生活場景，寫一條自然的朋友圈文案。", "寫一條自然的朋友圈文案。");
  if (p.has("隨手一發的短句即可")) p.line("- 文案像隨手一發，可以喪、可以皮、可以炫、可以陰陽，貼合{{char}}此刻真實心情和性格。", "- 文案可以喪、可以鬧、可以炫、可以反諷，貼合{{char}}此刻真實心情和性格。");
  // 留言、回覆
  if (p.hasLine("- 可以使用emoji") && p.line(EMOJI, "- 可以使用emoji，直接輸出真實 emoji 字元，如 😂、😏；禁止使用方括號文字表情。")) p.line("- 可以使用emoji", null);
  if (p.hasLine("- 符合{{char}}的性格和說話方式")) p.line("- 符合角色可能的朋友圈回覆方式，具體問題具體分析。", "- 具體問題具體分析。");
  // 外文加譯文：同一條寫了兩次
  if (p.hasLine("- **非中文語言譯文輸出格式**：非中文語言，正文必須使用“原文|對應的繁體中文譯文”的格式輸出，必須有|分割符號。")
    && p.line("- **朋友圈正文雙語補充**：如果朋友圈正文、評論正文或回覆正文使用非中文，必須在同一段正文裡寫成“完整外文原文|完整繁體中文譯文”。", null))
    p.line("- **非中文語言譯文輸出格式**：非中文語言，正文必須使用“原文|對應的繁體中文譯文”的格式輸出，必須有|分割符號。", "- **非中文語言譯文輸出格式**：非中文語言，朋友圈、評論和回覆的正文都必須在同一段裡寫成“完整外文原文|完整繁體中文譯文”，必須有|分割符號。");
  // 可選動作
  if (p.hasLine(SPARINGLY)) p.line("這是可選動作，只在情境自然時使用。", null);
  if (p.has("超過一兩句就拆成多條，每條獨立包裹")) p.line("【示例】（像真人傳 LINE：拆成多條短訊息，每條都用一對 [訊息][/訊息] 單獨包裹）", "【示例】（像真人傳 LINE）");
}

function tidyPhone(p: Pack): void {
  // 聊天
  if (p.line("- #補充聯絡人 只能是 NPC，且必須和補充會話、補充群聊、補充動態中的人有呼應。", "- #補充聯絡人 只能是 NPC 聯絡人，不包含使用者，且必須和補充會話、補充群聊、補充動態中的人有呼應。")) p.line("- #補充聯絡人 只能是 NPC 聯絡人，不包含使用者。", null);
  if (p.line("- #補充動態 只能是其他 NPC 的朋友圈動態，不包含{{char}}自己的新動態，不包含使用者自己的新動態。", "- #補充動態 只能是其他 NPC 的朋友圈動態：[作者] 只能是 NPC，不能是{{char}}、不能是使用者。")) p.line("- #補充動態 的 [作者] 只能是 NPC，不能是{{char}}、不能是使用者。", null);
  if (p.line("- #補充群聊 只能是沒有使用者參與的補充群聊；使用者不能作為群成員、發言人或被直接提及為當前群聊參與者。", "- #補充群聊 只能是沒有使用者參與的補充群聊；使用者不能作為群成員、發言人或被直接提及為當前群聊參與者，群訊息也不要圍繞使用者展開。")) p.line("- #補充群聊 裡不能出現使用者發言，群訊息也不要圍繞使用者作為當前參與者展開。", null);
  if (p.has("使用 (breath) 等語音標記，只輸出上述區塊格式內容。")) p.line("- 只輸出上述區塊格式內容。", null);
  // 備忘錄
  const literary = "- 在保持真實備忘錄質感的前提下，文字允許帶一點文學性、詩性和藝術感，但必須克制，不能寫成明顯的散文段落或小說獨白";
  if (p.line(literary, literary.replace("文字允許帶一點文學性、詩性和藝術感", "標題和正文允許帶一點文學性、詩性、意象和藝術感"))) {
    p.line("- 標題和正文可以有審美和意象，但仍然要像手機裡會真實寫下來的東西", null);
    p.line("- 文風可以有文學性、藝術感和意象表達，但必須仍屬於真實備忘錄範疇", null);
  }
  if (p.hasLine("- 主觀記錄統一使用第一人稱，像{{char}}寫給自己的備忘錄。")) p.line("- [正文] 使用第一人稱表達。", null);
  // 「只參考換行方式」跟「不要套用範例的斷句方式」打架：照禁止那句
  if (p.has("但不要機械套用範例的斷句方式") && p.hasLine("- 範例僅作格式參考，不得直接使用範例內容或文字")) p.line("正文風格範例（只參考段落密度和換行方式，不得照抄內容）：", "正文風格範例（只參考段落密度）：");
  if (p.hasLine("- 把它當成真實手機裡的私人備忘錄，而不是小說旁白")) p.line("- 內容要像真實手機備忘錄，具體、有生活痕跡、有可讀資訊", "- 內容要具體、有生活痕跡、有可讀資訊");
}

/** 組好整包以後叫一次；看包裡真的有哪一段才整理那一段 */
export function tidyAppMessages(messages: Message[], names: Names): void {
  const p = pack(messages, names);
  if (p.has("<vn_output_format>")) tidyVn(p);
  if (p.has("<diary_entry_instruction>")) tidyDiary(p);
  if (p.has("<moments_")) tidyMoments(p);
  if (p.has("<checkphone_")) tidyPhone(p);
}

const CALL_LEAD = "口語，沒說完也行；一次說幾句照上面的通話格式。另外設定或世界書寫明的字數、則數、文風照那個。";
/** 通話：今天幾號、字數照誰的，「此刻」和回話前的提醒離輸出更近，前面那次不送 */
export function tidyCallMessages(messages: Message[], names: Names): void {
  const p = pack(messages, names), dated = p.has("### 此刻", "\n- 今天是 ");
  const limits = p.has("- 像平常講電話，口語；一次說幾句照上面的通話格式。字數、則數、文風有設定就照設定，沒設定就照世界書寫明的。");
  messages.forEach((m, i) => {
    if (m.role !== "system" || typeof m.content !== "string" || m._debugMeta?._fromHistory) return;
    let text = m.content;
    if (dated) text = text.replace(/(<(?:voice|video)_call_format>[^\n]*\n[^\n]*)\n今天：[^\n]*(?=\n)/, "$1");
    if (limits && text.includes("【聊天怎麼說話】照真人講電話那樣")) text = text.replace(CALL_LEAD, "口語，沒說完也行。");
    if (text !== m.content) messages[i] = { ...m, content: text };
  });
}

/** 在場：主持人那份（可以自己改）開頭講過「不扮演嘉賓、不替使用者回答」，任務那幾行就不再講 */
export function tidyHostSystem(host: string, lines: string[]): string[] {
  if (!host.includes("你不扮演嘉賓，也不替使用者回答；")) return lines;
  return lines.map(line => line === "你不扮演嘉賓，也不替使用者回答。你只負責做足功課、提出有現場感和人物縱深的問題。" ? "你要做足功課、提出有現場感和人物縱深的問題。"
    : line === "問題要推動對談，不要總結，不要代答。" ? "問題要推動對談，不要總結。" : line);
}
