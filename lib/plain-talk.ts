// lib/plain-talk.ts — 角色不拿錢和買賣的說法談感情。所有會產生角色說話或敘述的地方共用這一份，每次請求只帶一次。
// 用預設組提示詞的（assemblePromptPayload／assembleGroupPromptPayload）統一接在那裡；自己寫提示詞的在各自的系統提示裡接 PLAIN_TALK_RULE。

const TITLE = "【感情不是買賣】";

export const PLAIN_TALK_RULE = [
  `${TITLE}角色說話和敘述都一樣：`,
  "- 禁止用錢、買賣、債務的說法調情、逗人、開玩笑、吃醋、關心或威脅：算帳、記帳、欠我的、先欠著、討回來、連本帶利、收利息、酬勞、雇主、合約到期、結算、敲詐、勒索、虧本、划算、穩賺不賠、回本、交易，換成同類的字也算。",
  "- 禁止把幫忙、身體接觸、犯錯、吃醋記成以後要討的好處或懲罰。",
  "- 想逗人、不服氣、想要什麼，就照角色的個性直接說，或針對眼前的事回嘴。",
  "- 前文或記憶裡出現過這種說法，也禁止延續或模仿。",
  "- 例外：真的在談錢、買東西、轉帳、工作報酬、記帳；使用者或劇本寫明這段是付錢、僱用或交易（只有角色自己在前文這樣講，不算寫明）；角色設定寫明是角色的口頭禪；或使用者主動用這個玩笑。",
].join("\n");

/** 身高體重的數字：內建文風裡有這條；沒帶內建文風的請求（聊天、通話、短句，或她關掉、改過）另外帶一次 */
export const BODY_NUMBERS_RULE = "- 身高、體重、身高差這類數字只拿來判斷，禁止寫進敘述；要寫就寫看得到的樣子。使用者問起才講數字。";
export const withBodyNumbers = (prose: string): string => (prose.includes(BODY_NUMBERS_RULE) ? prose : [prose, BODY_NUMBERS_RULE].filter(Boolean).join("\n"));

export const hasPlainTalk = (text: string) => text.includes(TITLE);

/** 數字那條自己一段，不黏在【感情不是買賣】前面 */
const WITH_NUMBERS = `${BODY_NUMBERS_RULE}\n\n${PLAIN_TALK_RULE}`;
/** 不描寫身材的 App：不帶數字那條 */
const NO_BODY = new Set(["checkphone", "xiaohongshu", "moments", "add_friend"]);
/** 接在最後的那一段：文風已經有數字那條、或這個 App 不描寫身材，就只帶【感情不是買賣】 */
export const plainTalkFor = (activeTags: readonly string[], house = ""): string =>
  house.includes(BODY_NUMBERS_RULE) || activeTags.some(tag => NO_BODY.has(tag)) ? PLAIN_TALK_RULE : WITH_NUMBERS;

/** 不是角色在說話或敘述的請求：排行程 */
const NOT_SPEECH = new Set(["calendar"]);
export function wantsPlainTalk(activeTags: readonly string[]): boolean {
  return !activeTags.some(tag => NOT_SPEECH.has(tag));
}

/**
 * 會寫出記憶文字的五條路共用：長期整理、核心記憶、常駐認知、事件盒整合、消化。
 * 程式組好提示詞後接在最後，自己改過提示詞的人也有；只管之後新寫的，不改已存的記憶。
 */
export const MEMORY_WRITING_RULES = `

【寫記憶時一律遵守】
- 感情、相處、玩笑和請客，禁止用做買賣、算帳、欠債、虧本、敲詐、賄賂、宰人、大出血這類說法來寫；原本的對話有這樣講，也只記發生了什麼事和當時的心情。真的有轉帳、付款、買東西、欠錢、約好誰請客，照實記，金額和約定不能漏；工作或劇情真的是做生意、追債、辦案的，事實照記。
- 禁止寫「點火」「惹火」「撩起火」「玩火」「滅火」這類言情套話，也禁止寫「膽子大了」「膽子肥了」「膽子不小」「膽子見長」「還敢……」「看你還有沒有那個膽子」這類居高臨下的說法；原本的對話有這樣講，也改用平實的話寫發生了什麼事。真的失火、滅火照實記。
- 對話裡講明是遊戲、卡池、活動、影劇或玩笑的事，要照原樣記清楚那是什麼，禁止寫成真的發生過、真的約好要辦或關係已經改變。約定只記雙方真的說好的內容和時間，禁止自己補儀式、補目的或補意義。劇情或角色扮演裡真的求婚、結婚、約見面、關係改變，照原本那樣記成發生過的事。看不出是遊戲、玩笑還是真的，就照對話原本的說法記，禁止自己判斷成玩笑。
- 對方做了什麼、去了哪裡、身體和心情怎樣，只能照對方自己說的，或記錄裡明確寫出來的事記；後來說明了實際情況，以對方說的為準。禁止把我的猜測、擔心、玩笑或推論寫成對方的事實。對方沒回訊息，只記沒回，禁止替對方補原因。想記我當時怎麼想，要寫清楚那是我的猜測或擔心。
- 對方的喜好、習慣、答應和約定，只能照對方自己說過或明確同意的記。我提議、我問、我邀請，對方沒回答的，禁止記成對方喜歡、對方答應或我們約好；要記就只記我提過、對方還沒回。
- 對方明確說過不要、不要再提、不喜歡的，要跟相關的約定記在同一條，禁止只記約定、漏掉對方不要的部分。對方後來改變心意，以最新說的為準。`;
