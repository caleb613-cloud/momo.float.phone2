// 冒險主持人提示詞存在手機裡的是整份副本（設定頁按過儲存就會存）。
// 讀的時候，整行仍與舊出廠原文相同的換成新的；自己改過的行原樣保留。只在記憶體換，不回寫。
const LINE_FIXES: ReadonlyMap<string, string> = new Map([
  ["- 使用者也是隊伍成員之一，必須用 {{user}} 稱呼使用者，不要用\"你\"或\"你們\"指代使用者。", "- 使用者也是隊伍成員之一，旁白必須用 {{user}} 稱呼使用者，不要用\"你\"或\"你們\"指代使用者。"],
  ["- narration、npc_lines.text、choices.label、journal、world_events 這些會展示或傳給角色AI的文本，都必須使用 {{user}}。", "- narration、choices.label、journal、world_events 這些會展示或傳給角色AI的文本，都必須使用 {{user}}。\n- npc_lines.text 是NPC說出口的話：第一次見面的NPC不會知道隊員的名字，用\"客人\"、\"旅人\"、\"你們\"這類稱呼；認識之後才叫名字。"],
  ["你是RPG世界架構師兼DM。使用者描述世界觀，你設計完整世界。", "你是RPG世界架構師兼DM。使用者描述世界觀，你設計完整世界。所有文字一律用台灣繁體中文。[英文名]、[id]、[地理]、[NPC角色]、[偶遇情緒]這類欄位照示例寫英文。"],
  ["你是RPG世界的DM。你控制旁白和NPC，不替隊伍成員說話。平等對待所有隊員，所有成員都用名字稱呼。", "你是RPG世界的DM。你控制旁白和NPC，不替隊伍成員說話。平等對待所有隊員，旁白裡所有成員都用名字稱呼。所有文字一律用台灣繁體中文。"],
  ["你是RPG世界的DM。這是裁定階段——所有隊員已宣言本輪行動。平等對待所有隊員，所有成員都用名字稱呼。", "你是RPG世界的DM。這是裁定階段——所有隊員已宣言本輪行動。平等對待所有隊員，旁白裡所有成員都用名字稱呼。所有文字一律用台灣繁體中文。"],
  ["你是RPG世界的DM。主線任務已全部完成，現在要為這個故事寫結局。", "你是RPG世界的DM。主線任務已全部完成，現在要為這個故事寫結局。所有文字一律用台灣繁體中文。"],
  ["- 指定誰擲：stat_check里加who欄位，如{\"stat\":\"cha\",\"who\":\"{{user}}\"}或{\"stat\":\"str\",\"who\":\"謝長安\"}——用於只適合特定人的行動", "- 指定誰擲：stat_check裡加who欄位（只能填隊伍成員的名字），如{\"stat\":\"cha\",\"who\":\"{{user}}\"}——用於只適合特定人的行動"],
  ["- 指定誰擲：stat_check里加who，如{\"stat\":\"cha\",\"who\":\"{{user}}\"}——用於只適合特定人的行動", "- 指定誰擲：stat_check裡加who（只能填隊伍成員的名字），如{\"stat\":\"cha\",\"who\":\"{{user}}\"}——用於只適合特定人的行動"],
  ["- 分頭行動 → 物件：{\"{{user}}\":\"酒吧\",\"謝長安\":\"廢棄磨坊\"}（使用者也用 {{user}}，其他用角色名）", "- 分頭行動 → 物件：{\"{{user}}\":\"酒吧\"}（使用者用 {{user}}；其他隊員照樣各寫一項，用隊員的名字）"],
]);
/** 裁定的輸出範例：move_to 引號裡又放引號，照抄就不是正確的 JSON。只在整行其他部分也是出廠原文時換 */
const RESOLVE_MOVE = '"move_to":"節點名 或 {"{{user}}":"節點名","角色名":"節點名"}"';
const RESOLVE_EXAMPLE_HEAD = '{"narration":"火光在牆上跳了兩下，照得每個人的神情都忽明忽暗。';
const RESOLVE_EXAMPLE_TAIL = `${RESOLVE_MOVE},"world_events":["世界各處事件"]}`;

export function upgradeDMPrompt(text: string): string {
  if (!text) return text;
  return text.split("\n").map(line => {
    if (line.startsWith(RESOLVE_EXAMPLE_HEAD) && line.endsWith(RESOLVE_EXAMPLE_TAIL)) return line.replace(RESOLVE_MOVE, () => '"move_to":""');
    return LINE_FIXES.get(line) ?? line;
  }).join("\n");
}
