// lib/preset-brand-lines.ts — 2026-12-30 把給角色看的「微信」換成 LINE。存著的預設送出時最後才換：整行跟以前出廠一字不差才算，自己改過的行不動。
// 查手機的微博、抖音在 checkphone-factory-compat 的用詞表。真的連微信的功能（微信接入、雲端同步）不在這裡。

export const BRAND_LINES: Record<string, ReadonlyArray<readonly [string, string]>> = {
  chat_immersion_instruction: [
    ["你現在進行沉浸式【微信體】角色扮演，你扮演的角色是{{char}}。像真人傳訊息：長短、語氣和節奏照{{char}}自己的說話習慣與當下情境，語句連貫，符合現實邏輯。",
      "你現在進行沉浸式【LINE 聊天】角色扮演，你扮演的角色是{{char}}。像真人傳訊息：長短、語氣和節奏照{{char}}自己的說話習慣與當下情境，語句連貫，符合現實邏輯。"],
    ["以下是具體的使用者人設、世界設定、你的人設、其他補充資訊、記憶、可執行動作、線上聊天指令格式等，請你根據以下資訊，自然的與使用者展開微信互動。",
      "以下是具體的使用者人設、世界設定、你的人設、其他補充資訊、記憶、可執行動作、線上聊天指令格式等，請你根據以下資訊，自然的與使用者展開 LINE 互動。"],
  ],
  chat_output_format: [
    ["你正在即時通訊app中與{{user}}進行即時微信聊天。",
      "你正在即時通訊app中與{{user}}進行即時 LINE 聊天。"],
  ],
  chat_offline_format: [
    ["- 線下模式不是微信體，不要輸出聊天氣泡格式，不要拆成多條短訊息。",
      "- 線下模式不是 LINE 聊天，不要輸出聊天氣泡格式，不要拆成多條短訊息。"],
  ],
  moments_post: [
    ["你正在使用微信朋友圈功能。請以{{char}}的身份發一條朋友圈動態。",
      "你正在使用朋友圈功能。請以{{char}}的身份發一條朋友圈動態。"],
  ],
  moments_npc_reaction: [
    ["- 否則，禁止使用他們的身份和{{char}}的朋友圈互動——他們根本不是{{char}}的微信好友！同在{{user}}的群聊裡也不代表互相認識。",
      "- 否則，禁止使用他們的身份和{{char}}的朋友圈互動——他們根本不是{{char}}的 LINE 好友！同在{{user}}的群聊裡也不代表互相認識。"],
  ],
  moments_optional_actions: [
    ["【示例】（像真人發微信：拆成多條短訊息，每條都用一對 [訊息][/訊息] 單獨包裹）",
      "【示例】（像真人傳 LINE：拆成多條短訊息，每條都用一對 [訊息][/訊息] 單獨包裹）"],
  ],
  group_chat_format: [
    ["你正在模擬一個微信群聊中的多個角色。群名：{{group}}。",
      "你正在模擬一個 LINE 群聊中的多個角色。群名：{{group}}。"],
  ],
  group_voice_call_format: [
    ["你正在模擬微信群成員一起進行【群語音通話】。群名：{{group}}。assistant 是之前通話中的發言，user 是 {{user}} 在通話裡說的話。",
      "你正在模擬 LINE 群成員一起進行【群語音通話】。群名：{{group}}。assistant 是之前通話中的發言，user 是 {{user}} 在通話裡說的話。"],
  ],
  group_video_call_format: [
    ["你正在模擬微信群成員一起進行【群視訊通話】。群名：{{group}}。assistant 是之前視訊通話中的發言，user 是 {{user}} 在視訊通話裡說的話。",
      "你正在模擬 LINE 群成員一起進行【群視訊通話】。群名：{{group}}。assistant 是之前視訊通話中的發言，user 是 {{user}} 在視訊通話裡說的話。"],
  ],
  group_chat_offline_format: [
    ["你正在模擬一個微信群成員共同參與的【群聊線下模式】場景。群名：{{group}}。這不是即時通訊聊天，而是線下場景中的多人互動文本。",
      "你正在模擬一個 LINE 群成員共同參與的【群聊線下模式】場景。群名：{{group}}。這不是即時通訊聊天，而是線下場景中的多人互動文本。"],
  ],
};

const NAMES: Record<string, string> = { "▸ 微信體沉浸指令": "▸ LINE 聊天沉浸指令", "▸ 查手機·抖音": "▸ 查手機·Reels", "▸ 查手機·微博": "▸ 查手機·Threads" };
/** 預設清單上顯示的名字：存著的不改 */
export const currentPresetName = (name: string): string => NAMES[name] ?? name;
