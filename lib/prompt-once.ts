// lib/prompt-once.ts — 劇情、私聊線下、群聊線下送出前的最後一道：同一件事整包只講一次。
// 整包是好幾塊拼的（輸出格式、內建文風、故事檔案、接續提醒、這一輪的寫法），各寫各的時候會重複或互相打架。
// 這裡只看「這一包真的有什麼」：
//   - 出廠格式裡的行，整行一字不差才動；使用者改過的對不上，原樣留著。
//   - 跟內建文風重複的，拿掉外面那句、留文風那句。文風關掉、清空、改過時包裡沒有那句，外面這句就照送。
//   - 內建文風五段和 LONG_TURN_LINES 一個字都不動。
//   - 其他的留在最後「這一輪的寫法」，離輸出最近。
// 只動 App 自己寫的系統訊息，不碰對話紀錄；存著的預設也不回寫。純字串比對，不打 API。
import { swapWholeLines } from "./whole-line";
import {
  GROUP_OFFLINE_CONTENT_RULE_NOVEL, GROUP_OFFLINE_PERSON_RULES, GROUP_OFFLINE_STYLE_RULES, HAPPENED_RULE, LEGACY_STORY_TONE_RULE, NOT_FOR_USER_RULE, OFFLINE_CONTENT_RULE_NOVEL,
  OFFLINE_LENGTH_MARKER, OFFLINE_LENGTH_TEXT, OFFLINE_OPTIN_LENGTH, OFFLINE_PERSON_RULES, OFFLINE_STYLE_RULES, OFFLINE_WRITING_RULES, offlineProseRules, STORY_TAIL_PLACEMENT_RULE, STORY_WRITING_RULES, STORY_XML_FIELDS_RULE, USER_SPEECH_RULE,
} from "./chat-offline-bridge";
import { PROSE_LINES } from "./house-prose";
import { LONG_TURN_LINES } from "./writing-habits";

type Message = { role: string; content: unknown; _debugMeta?: { _fromHistory?: boolean } };
/** user：每輪那行怎麼叫她；也試格式裡的叫法（她沒填名字時，兩邊的代稱不一樣） */
type Names = { char: string; user: string };
const NO_NAME = ["使用者", "對方", "你", "User"];

const OFFLINE_TURN = "### 這一輪的寫法（線下）", STORY_TURN = "### 這一輪的寫法（劇情）", JOIN = "【從這裡接】", STORY_FILE = "# 劇情怎麼走", STORY_SETTINGS = "# 當前劇情 APP 專屬生成設定", STORY_CAST = "# 多人見面劇情";

/** 這一包裡 App 自己寫的系統訊息；改完放回原本的陣列 */
function pack(messages: Message[], names: Names) {
  const users = NO_NAME.includes(names.user) ? [names.user, ...NO_NAME.filter(name => name !== names.user)] : [names.user];
  const fill = (text: string, user = names.user) => text.split("{{char}}").join(names.char).split("{{user}}").join(user);
  const own = (m: Message): m is Message & { content: string } => m.role === "system" && typeof m.content === "string" && !m._debugMeta?._fromHistory;
  const each = (change: (text: string) => string) => messages.forEach((m, i) => {
    if (!own(m)) return;
    const next = change(m.content);
    if (next !== m.content) messages[i] = { ...m, content: next };
  });
  const has = (text: string) => users.some(user => { const want = fill(text, user); return messages.some(m => own(m) && m.content.includes(want)); });
  return {
    /** 這一包真的有送這幾句（內建文風有沒有送，看這個，不看設定） */
    has: (...texts: string[]) => texts.every(has),
    /** 出廠的那一整行還在（她在後面加過字的不算） */
    hasLine: (text: string) => users.some(user => messages.some(m => own(m) && swapWholeLines(m.content, fill(text, user), null) !== m.content)),
    /** 出廠的整行（可以連續幾行）換成 to；null 是整行拿掉。回傳有沒有換到 */
    line(from: string, to: string | null): boolean {
      let hit = false;
      for (const user of users) each(text => { const next = swapWholeLines(text, fill(from, user), to === null ? null : fill(to, user)); hit ||= next !== text; return next; });
      return hit;
    },
    /** App 每輪自己組的那一則（用標題認），換掉裡面的一截。回傳有沒有換到 */
    turn(head: string, from: string, to: string): boolean {
      const want = fill(from), put = fill(to);
      let hit = false;
      each(text => {
        // 標題前面可能還有別的提醒，但不會是整份預設
        if (!text.includes(head) || text.includes("_format>") || !text.includes(want)) return text;
        hit = true;
        return text.split(want).join(put);
      });
      return hit;
    },
  };
}
type Pack = ReturnType<typeof pack>;

const LONG_BANS = LONG_TURN_LINES[2];
/** 「不代寫」那條去掉標題的內容 */
const notForUserBody = () => NOT_FOR_USER_RULE.slice(NOT_FOR_USER_RULE.indexOf("只寫發生過的"));
const KEEP_TO_USER = "打電話、傳訊息過去，寫到等{{user}}接或回就停";

/** 接續提醒、分清她說的和寫的：不代寫只留最完整的那條 */
function tidyShared(p: Pack, head: string): void {
  // 分清她說的和寫的：不替她補台詞，前面那條已經講了
  const speech = USER_SPEECH_RULE.replace("，不改寫、不替{{user}}補台詞。", "，不改寫。");
  const guarded = p.has("禁止替{{user}}寫台詞") || p.has("禁止替{{user}}編台詞");
  if (guarded) { p.line(USER_SPEECH_RULE, speech); p.turn(head, USER_SPEECH_RULE, speech); }
  if (guarded || p.has(PROSE_LINES.notForUser)) p.turn(JOIN, "禁止替{{user}}決定動作、說話或答應；", "");
  if (p.has(LONG_BANS)) p.turn(JOIN, "禁止只把上一段的描寫換句話再說一次；", "");
  if (p.has(PROSE_LINES.wants)) for (const char of ["{{char}}", "在場的角色", "在場的成員"]) p.turn(JOIN, `先想此刻想要什麼、在意什麼、打算怎麼做，再照${char}的個性、彼此的關係和眼前的情況，主動往那個方向去做、去說、去要。`, "先想打算怎麼做，再照彼此的關係和眼前的情況，主動往那個方向走。");
  // 開頭怎麼起筆、想法和決定不代寫：內建文風有就留那邊的
  if (p.has(PROSE_LINES.opening)) p.turn(head, "開頭從角色的新反應、動作或直接回話切進去，禁止重播", "禁止重播");
  if (p.has(PROSE_LINES.notForUser)) p.turn(head, "禁止替{{user}}寫台詞、動作、表情、想法或決定", "禁止替{{user}}寫台詞、動作、表情");
}

// ── 線下（私聊、群聊、圍觀群）──

/** 內建預設裡的群像敘事和避免流水帳：十一行講的是四件事 */
const GROUP_SCENE_OLD = [
  "- 群聊線下模式不是多人平均出場，也不是群成員輪流彙報，而是以 {{user}} 為中心、有鏡頭焦點的群像小說片段。",
  "- 每輪先根據 {{user}} 的輸入、當前衝突、關係張力和上一輪場景，判斷本輪的主要出場角色；通常只需要 1-2 個角色承擔主要互動。",
  "- 主要角色負責推動動作、對話和情緒變化；次要角色只在必要時給出短暫反應、背景存在或一句插話。",
  "- 不要為了覆蓋所有群成員而逐個安排動作或臺詞。沒有推動場景作用的角色可以沉默、旁觀、暫時離開鏡頭，甚至完全不出現在本輪正文裡。",
  "- 多人同時在場時也要有主次：鏡頭可以跟隨 {{user}} 和當前最相關的角色，不需要平均分配篇幅。",
  "- 敘事應按因果、動作承接和情緒流動推進，而不是按角色名單逐個交代。",
  "",
  "## 避免流水賬",
  "- 避免寫成「A 做了什麼，B 做了什麼，C 又做了什麼」的平鋪列表。",
  "- 避免給每個角色都分配無意義動作，比如看了看、點點頭、沉默了一下、站在旁邊。",
  "- 如果一個角色本輪沒有戲劇作用，就不要硬寫他。",
].join("\n");
const GROUP_SCENE = [
  "- 不是多人平均出場，也不是輪流彙報，而是以 {{user}} 為中心、有鏡頭焦點的群像小說片段：先看 {{user}} 的輸入、當前衝突、關係張力和上一輪場景，決定這一輪主要寫誰，通常 1-2 個；鏡頭跟著 {{user}} 和當前最相關的角色。",
  "- 主要角色推動動作、對話和情緒變化；次要角色只在必要時給出短暫反應、背景存在或一句插話。沒有推動場景作用的角色可以沉默、旁觀、暫時離開鏡頭，甚至完全不出現，不要硬寫。",
  "- 按因果、動作承接和情緒流動推進，不要按角色名單逐個安排動作或臺詞，避免寫成「A 做了什麼，B 做了什麼，C 又做了什麼」的平鋪列表。",
  "- 避免給每個角色都分配無意義動作，比如看了看、點點頭、沉默了一下、站在旁邊。",
].join("\n");
/** 圍觀群：跟 preset-factory-compat 的 SPECTATOR_OFFLINE_WORDS 換過的一樣 */
const spectator = (text: string) => text
  .replace("而是以 {{user}} 為中心、有鏡頭焦點", "而是以群成員之間的互動為中心、有鏡頭焦點")
  .replace("- 每輪先根據 {{user}} 的輸入、當前衝突", "- 每輪先根據當前衝突").replace("先看 {{user}} 的輸入、當前衝突", "先看當前衝突")
  .replace("鏡頭可以跟隨 {{user}} 和當前最相關", "鏡頭可以跟隨當前最相關").replace("鏡頭跟著 {{user}} 和當前最相關", "鏡頭跟著當前最相關");

export function tidyOfflineMessages(messages: Message[], names: Names, { group = false, absent = false }: { group?: boolean; absent?: boolean } = {}): void {
  const p = pack(messages, names);
  if (!p.has(OFFLINE_TURN)) return;

  // 人稱、稱呼：每輪那行照她的性別寫好了，格式裡的不再送
  if (p.line((group ? GROUP_OFFLINE_PERSON_RULES : OFFLINE_PERSON_RULES)[0], null)) p.turn(OFFLINE_TURN, "用名字或他／她，不寫成「我」；", "用名字或他／她，不寫成「我」，角色卡或世界書寫成第一人稱的，只當說話口吻參考；");
  p.line(OFFLINE_PERSON_RULES[1], null);

  // 不代寫：併進每輪那行。圍觀群她不在場，由「不在場」那條管
  const told = `- {{user}}的言行只照{{user}}實際寫的，禁止編{{user}}沒說、沒做、沒遇到的事；${KEEP_TO_USER}；`;
  let full = false;
  if (absent) {
    for (const rule of [HAPPENED_RULE, USER_SPEECH_RULE]) p.line(rule, null);
  } else if (p.hasLine(NOT_FOR_USER_RULE)) {
    const body = notForUserBody().replace("禁止編{{user}}的處境或沒發生過的事。", "禁止編{{user}}的處境，或{{user}}沒說、沒做、沒遇到的事。").replace(/。$/, "");
    full = p.turn(OFFLINE_TURN, told, `- **不代寫{{user}}**：${body}；${KEEP_TO_USER}。\n- `);
    if (full) p.line(NOT_FOR_USER_RULE, null);
  } else if (p.hasLine(HAPPENED_RULE) && p.turn(OFFLINE_TURN, told, `- **只寫發生過的**：{{user}}的言行只照{{user}}實際寫的，禁止替{{user}}編台詞、動作、處境，或{{user}}沒說、沒做、沒遇到的事；${KEEP_TO_USER}。\n- `)) {
    p.line(HAPPENED_RULE, null);
  }

  // 篇幅：格式裡只說像一段章節，寫多長、停在哪裡都在每輪那行
  const waits = full || absent || p.has(PROSE_LINES.wait, PROSE_LINES.notForUser);
  const brief = p.has(PROSE_LINES.weight) ? "過場短，整段篇幅不因此變短。" : "過場一兩句帶過，把字數留給重要的地方寫細，整段篇幅不因此變短。";
  const short = [
    p.line(OFFLINE_CONTENT_RULE_NOVEL, `- <content> 中寫本輪線下互動正文，像小說裡的一段章節，長短照最後「這一輪的寫法」。${brief}`),
    p.line(GROUP_OFFLINE_CONTENT_RULE_NOVEL, "- <content> 中寫本輪群成員互動的連續線下敘事，像小說裡的一段章節，長短照最後「這一輪的寫法」。"),
    p.line(OFFLINE_OPTIN_LENGTH, null),
  ].some(Boolean);
  if (short) {
    const stop = waits ? "" : "；寫到需要{{user}}回應的地方就停，禁止為了拉長替{{user}}說話、行動或決定";
    p.turn(OFFLINE_TURN, `${OFFLINE_LENGTH_MARKER}：有東西寫就盡量往下寫，分成幾個段落，不用提早收尾${absent ? "" : "；寫到需要{{user}}回應的地方就停"}。`,
      `${OFFLINE_LENGTH_MARKER}：場面有東西寫就盡量往下寫，寫多長都可以，不用提早收尾；不重複前文、不硬湊字數${stop}。`);
    p.line("（示例只示意寫法，篇幅照上面的要求）</content>", "（示例只示意寫法，篇幅照最後「這一輪的寫法」）</content>");
    p.line("<content>〈這一輪的正文：A、B 的動作、對白和場景，分成幾個段落，篇幅照上面的要求〉</content>", "<content>〈這一輪的正文：A、B 的動作、對白和場景，分成幾個段落，篇幅照最後「這一輪的寫法」〉</content>");
  }

  // 分段和對白：每輪那行講完整
  const layout = offlineProseRules()[0].replace("- **分段與對白**：", "");
  if (p.hasLine(offlineProseRules()[0]) && [["對白每一千字約 4–7 句，另起一段、用「」。", layout], ["- 分成幾個段落；對白另起一段、用「」。", `- ${layout}`]].map(([from, to]) => p.turn(OFFLINE_TURN, from, to)).some(Boolean)) {
    p.line(offlineProseRules()[0], null);
    if (p.has(PROSE_LINES.breaks)) p.turn(OFFLINE_TURN, "對白另起一段、用「」", "對白用「」");
  }

  // 側重內心：旁白不替情緒下註解，每輪那段一定有
  if (p.has(LONG_BANS)) {
    p.line(OFFLINE_STYLE_RULES.inner, OFFLINE_STYLE_RULES.inner.replace("，禁止旁白替他解釋是什麼情緒", ""));
  }
  if (group) {
    const knows = p.has(PROSE_LINES.knows), quiet = p.has(LONG_BANS);
    for (const rule of Object.values(GROUP_OFFLINE_STYLE_RULES)) {
      let next = quiet ? rule.replace("，禁止旁白替他們解釋是什麼情緒", "") : rule;
      if (knows || p.has("不要讓角色知道自己不應知道的資訊。")) next = next.replace("；每個人只想得到自己知道的事", "");
      if (next !== rule) p.line(rule, next);
    }
    if (knows) p.line("- 每個角色的語氣、行為和資訊邊界必須符合各自人設。不要讓角色知道自己不應知道的資訊。", "- 每個角色的語氣、行為和資訊邊界必須符合各自人設。");
    const [from, to] = absent ? [spectator(GROUP_SCENE_OLD), spectator(GROUP_SCENE)] : [GROUP_SCENE_OLD, GROUP_SCENE];
    if (p.line(from, to)) p.line("- 不需要每個成員都發言；根據情境自然決定誰參與、誰旁觀、誰沉默。", null);
  } else {
    // 開頭已經說了不是即時通訊聊天
    if (p.has("【線下模式】角色扮演，不是即時通訊聊天。")) p.line("- 線下模式不是 LINE 聊天，不要輸出聊天氣泡格式，不要拆成多條短訊息。", "- 不要輸出聊天氣泡格式，不要拆成多條短訊息。");
    // 想起的事怎麼用，記憶那段講了
    if (p.has("沒關係就不要提。")) p.turn(OFFLINE_TURN, "一段最多帶一件舊事，跟眼前有關才提；", "一段最多帶一件舊事；");
  }
  tidyShared(p, OFFLINE_TURN);
}

// ── 劇情 ──

export function tidyStoryMessages(messages: Message[], names: Names, { multi = false }: { multi?: boolean } = {}): void {
  const p = pack(messages, names), who = multi ? "在場的角色" : "{{char}}";
  if (!p.has(STORY_TURN)) return;

  // 人稱：格式說「前文都不換」，每輪那行又說前文寫錯的直接改過來；留每輪那行
  if (p.line(STORY_WRITING_RULES[0], null)) p.turn(STORY_TURN, "用名字或他／她，不寫成「我」；", "用名字或他／她，不寫成「我」，整段不換人稱；");

  // 不代寫：併進每輪那行；故事檔案、字數、多人那段各自附的那半句拿掉
  const told = "- {{user}}的言行只照{{user}}實際寫的，不編{{user}}沒說、沒做、沒遇到的事；";
  if (p.hasLine(NOT_FOR_USER_RULE)) {
    const body = notForUserBody().replace("禁止編{{user}}的處境或沒發生過的事。", "禁止編{{user}}的處境，或{{user}}沒說、沒做、沒遇到的事。").replace("只寫{{char}}和場上配角的", multi ? "只寫在場的角色和配角的" : "只寫{{char}}和場上配角的");
    if (p.turn(STORY_TURN, told, `- **不代寫{{user}}**：${body}\n- `)) p.line(NOT_FOR_USER_RULE, null);
  }
  if (p.has("禁止替{{user}}寫台詞、動作、表情、想法或決定")) {
    p.turn(STORY_TURN, "禁止湊字，禁止重複，禁止替{{user}}決定或說話。", "禁止湊字，禁止重複。");
    p.turn(STORY_FILE, "等{{user}}回應。禁止替{{user}}決定、說話或答應。", "等{{user}}回應。");
    p.turn(STORY_CAST, "；不要把多人合併成同一個說話者，也不要代替使用者決定行動。", "；不要把多人合併成同一個說話者。");
  }

  // 故事怎麼走：內建文風有寫的留那邊，這裡只留它沒寫到的
  if (p.has("要停下來等{{user}}之前，先把這一段寫足")) p.turn(STORY_FILE, "先照規定的字數寫足這一段，寫到", "寫到");
  if (p.has(PROSE_LINES.wait) || p.has("場景停在{{user}}可以接話或行動的地方")) p.turn(STORY_FILE, `- 需要{{user}}決定的時刻，寫到${who}說完或停下就收，等{{user}}回應。\n`, "");
  if (p.has(PROSE_LINES.knows)) p.turn(STORY_FILE, `- ${who}只能照自己看到、聽到、被告知的事行動。禁止說破`, "- 禁止說破");
  if (p.has(PROSE_LINES.slow)) p.turn(STORY_FILE, "改觀的事才會變。禁止一次道歉就全部沒事。", "改觀的事才會變。");
  if (p.has(PROSE_LINES.once)) p.turn(STORY_FILE, "- 牽手、告白、親吻這類第一次只有一次。前文、記憶或故事檔案裡有過的，禁止再寫成第一次。", "- 牽手、告白、親吻這類也算第一次；記憶或故事檔案裡有過的，禁止再寫成第一次。");
  if (p.has("禁止把兩人的互動寫成隔著手機、螢幕或訊息")) p.turn(STORY_FILE, "故事裡沒有就不用，見得到面時禁止拿訊息代替見面。", "故事裡沒有就不用。");

  // 分段和對白：引號怎麼用，正文格式那段講了
  if (p.has("你輸出的角色對白一律使用「」")) p.turn(STORY_TURN, "對白另起一段、用「」，穿插", "對白另起一段，穿插");
  if (p.has(PROSE_LINES.breaks)) p.turn(STORY_TURN, "對白另起一段，穿插", "對白穿插");

  // 輸出格式：同一件事寫兩行的併成一行
  p.line(STORY_XML_FIELDS_RULE, "- 回覆必須輸出 <content> 和 <summary> 兩個 XML 欄位；下面另外要求的欄位，照各自寫的位置加");
  if (p.has("- 禁止把回覆寫成手機聊天那種一行一條的即時訊息格式")) p.line("- <content> 中寫劇情正文，不要拆成多條手機短訊息", "- <content> 中寫劇情正文");
  if (p.has("- 禁止在開頭加說明文字，例如「以下是劇情回覆」") && p.line("- 僅輸出 XML 本體，不要附加額外說明", "- 僅輸出 XML 本體，不要附加額外說明，例如開頭的「以下是劇情回覆」")) p.line("- 禁止在開頭加說明文字，例如「以下是劇情回覆」", null);
  if (p.has("- 段落分明、標點正確；")) p.line("- <content> 保留正常段落結構", null);
  if (p.has(JOIN)) p.line("- 回覆要承接上一輪劇情，推動場景繼續向前發展", null);
  if (p.has(OFFLINE_WRITING_RULES[3])) p.line(LEGACY_STORY_TONE_RULE, null);
  // 狀態列、小劇場兩樣都開：放哪裡，方案和欄位順序已經寫了（只開一樣時照舊，那行還管「沒要求就不寫」）
  const order = "<content> → <story_status> → <story_theater> → <summary>，每個都要寫";
  if (p.turn(STORY_SETTINGS, `${order}。`, `${order}；狀態列和小劇場不要放進 <content> 裡。`)) p.line(STORY_TAIL_PLACEMENT_RULE, null);
  tidyShared(p, STORY_TURN);
}
