// lib/prompt-fold.ts — 線下、劇情、夢境送出前：內建文風跟最後那段講同一件事的，合成一條，只留在最後那段（離輸出最近）。
// 漫卷、日記、訪談、共創沒有最後那段，就在內建文風裡收成一條（foldProseInline）。對照表：docs/slim-talk/offline-story.md、dream-vn.md、diary-interview-cocreate.md。
// 每條禁止和它的改法都整條帶過去，前面那份拿掉；其他只把同一行裡重複的「禁止」收成一個。
// 出廠整行一字不差才動：她改過、清空、關掉，或世界書裡已經有的那一行對不上，最後那段就照原本的簡短版送。純字串比對，存著的不回寫。
import { OFFLINE_WRITING_RULES } from "./chat-offline-bridge";
import { HOUSE_PROSE_LEAD, PROSE_DEFAULTS, PROSE_LINES } from "./house-prose";
import type { Pack } from "./prompt-pack";
import { TONE_RULE } from "./tone-rule-text";
import { swapWholeLines } from "./whole-line";
import { LONG_TURN_LINES } from "./writing-habits";

/** start：出廠那一行的開頭；to：合併後的字；brief：最後那段原本的簡短說法，換成整條之後拿掉 */
export type Fold = { start: string; to: string; brief?: string };

/** 搬到最後那段的（上面寫了「下面每一條一律禁止」，這裡就不再每條寫一次「禁止」） */
export const FOLD_TO_TURN: readonly Fold[] = [
  { start: "- 禁止先否定再翻轉的句子", brief: "「不是……而是……」", to: "先否定再翻轉的句子：不是……，而是……、與其說……不如說……、這不叫……這叫……、你不是……你只是……。直接寫是什麼。" },
  { start: "- 禁止連著否定", brief: "「沒有……也沒有……」這類連著否定（「不A不B」套話也算）", to: "連著否定：沒有……沒有……、沒有……也沒有……、沒……沒……、沒……也沒……、不是……是……，「不A不B」套話也算。直接寫有什麼、是什麼。" },
  { start: "- 禁止寫他沒有做什麼", brief: "寫他沒有做什麼", to: "寫他沒有做什麼、沒有露出什麼反應。只寫實際發生的事。" },
  { start: "- 禁止硬湊對比來評角色", brief: "「最／真正／令人……的是……」", to: "硬湊對比來評角色：嘴上……倒是……、剛才還……這會兒……、更／最／真正／令人……的是……、說不清是……還是……。只寫他說了什麼、做了什麼；嘴硬心軟這類反差，讓讀的人自己看出來。" },
  { start: "- 禁止拿倒是、反倒", brief: "拿倒是／反倒／偏偏／居然硬轉", to: "拿倒是、反倒、偏偏、居然硬做轉折；事情真的出乎意料才用。" },
  { start: "- 禁止對仗宣言", to: "對仗宣言、三個一組的排比、「一半是……一半是……」。照平常說話的句子寫。" },
  { start: "- 禁止翻譯腔的連接詞", to: "翻譯腔的連接詞：在於……而非在於……、換句話說、也就是說、值得一提的是、某種程度上。直接把事情說出來。" },
  { start: "- 禁止用破折號", to: "用破折號製造停頓，要停就斷句。" },
  { start: "- 禁止用現成的身體反應", brief: "攥緊手／瞪大眼／瞳孔一縮這類現成反應", to: "用現成的身體反應起筆或交代情緒：攥緊手、瞪大眼、瞳孔一縮、倒抽一口氣、身體一僵、眉頭一皺。改寫這個人此刻才有的反應。" },
  { start: "- 禁止沉默蔓延", brief: "旁白替角色的情緒下註解", to: "讓抽象的東西自己動起來的句子：沉默蔓延、情緒翻湧。寫看得到的動作和東西。\n- 旁白替他解說心事、解釋動機、替情緒下註解：只有他自己知道、他甚至……、無時無刻不在提醒他……、這份溫柔底下藏著……；提醒讀者：他沒注意到、他不知道的是。" },
  { start: "- 禁止第一句先替整段下結論", to: "第一句先替整段下結論。開頭從他的新反應、動作或直接回話切進去，讓事情往前走一點。" },
  { start: "- 禁止在段尾補一句", brief: "段尾點題或昇華", to: "在段尾補一句點題、昇華、總結或預告。停在一個具體的動作、眼前的細節或順口的一句上，可以沒說完。" },
  { start: "- 禁止習慣性用表態", brief: "表態承諾收尾、好不好／行不行收尾", to: "習慣性用表態、承諾、宣誓、好不好、行不行收尾，平常收尾擺出等對方回話的樣子。寫完就停；真的有事要問照樣問，到了真的需要使用者回應的時刻，寫到那裡停下來等。" },
  { start: "- 禁止安慰範本", to: "安慰範本：接住你、穩穩地接住（真的伸手接東西時除外）、承接情緒、我一直都在、把自己交給我、你值得、允許自己脆弱、好好被愛、單獨一句「我在」（對方真的問在不在時才說）。要安慰，就說這個人此刻會說的話，或直接做一件事。" },
  { start: "- 禁止先肯定、打分數", brief: "先捧場或簽收", to: "先肯定、打分數、捧場再回應：說得對、問得好、很棒；簽收式的話：收下了、記在心裡了。說這個人自己的感受、喜好或意見；真心欣賞照個性說。" },
  { start: "- 對白禁止像說明書", brief: "對白解釋自己的動機", to: "對白像說明書，把前因後果和自己的動機解釋一遍。對白帶著當下的顧慮、掩飾、試探或偏心，可以欲言又止。" },
  { start: "- 禁止用「是誰……」", to: "用「是誰……」「到底是誰……」這種句型追究以前的事、逼人承認。有火氣或想追究，從眼前的東西、沉默或平實的一句話切入，照個性來。" },
  { start: "- 內容要往下走", brief: "同一層意思換句話講", to: "把上一段換句話再說一次，為了拉長把同一層意思換句話講好幾遍。內容要往下走：這一層說完就接著眼前的事往下寫，不是每一輪都要加新的事。" },
  { start: "- 燒水、走路", to: "燒水、走路、整理東西這類日常流程，原樣重複當填充；再寫要帶出時間、身體、情緒或劇情的變化。" },
  { start: "- 禁止搬出角色多年練就", to: "搬出角色多年練就的習慣，來解釋當下一個小動作。直接寫那個動作。" },
  { start: "- 情緒濃的時候禁止過度解說", to: "情緒濃的時候過度解說。讓他做一個具體的小動作、碰到真的東西（重量、溫度、觸感）或移開視線，就收段。" },
  { start: "- 禁止沒道理的擺拍", to: "沒道理的擺拍動作：拍衣服上不存在的灰塵、叼著沒點的菸。手上做的事要有當下的理由。" },
  { start: "- 段落長短要有變化", to: "每段一樣長，每段都照總說、分點、總結寫。段落長短要有變化。" },
  { start: "- 禁止給角色加設定沒有的自稱", to: "給角色加設定沒有的自稱、口頭禪、暱稱或招牌語氣，包括老子、爺、小爺這類自抬身價的自稱。" },
  { start: "- 禁止把平常的相處數成數字", brief: "數對方喊了幾聲或傳了幾則", to: "把平常的相處數成數字：第幾次、幾秒、幾分鐘、排名、記分、對方喊了幾聲或傳了幾則。場景真的需要數字才寫，禁止編出精確的數字；不確定就說不確定。" },
  { start: "- 普通的回答可以普通", to: "每句都要回擊、耍帥、撩人或佔上風。普通的回答可以普通：直接回答、讓一個玩笑過去、說不出妙語都行。不必每一輪都有新東西，講完或卡住時才帶新的。" },
  { start: "- 角色的職業、能力", brief: "前文點過的職業、能力、外貌特徵又拿出來寫", to: "前文點過的職業、能力、外貌特徵、過去的創傷又拿出來寫。一場最多點到一次，而且要讓事情因此有變化才寫。" },
];

/** 留在原處的：同一行裡的「禁止」收成一個；【禁用套話】標題寫了一律禁止，底下不再逐條寫 */
export const FOLD_IN_PLACE: readonly Fold[] = [
  { start: "- 重要的地方寫細", to: "- 重要的地方寫細，過場一兩句帶過。禁止每段一樣濃、連續三段寫同一種東西、每句對話都配一句形容語氣的話，或把五感逐一列一遍。" },
  { start: "- 「不A不B」套話", to: "- 「不A不B」套話：敘述裡用湊出來的四字詞形容動作、語氣、神情，不輕不重、不偏不倚、不急不慢、不慌不忙都算。直接寫他實際多快、多用力。正常的否定句不算。" },
  { start: "- 塑料詞", to: "- 塑料詞：古井無波、深不見底、幾不可聞、毫不拖泥帶水、當套話用的「無奈」。寫看得到、聽得到的樣子。" },
  { start: "- 貼標籤", to: "- 貼標籤：敘述用初戀臉，或地域、群體的標籤代替描寫，角色自己說的話不算。寫這個人實際的樣子。" },
  { start: "- 旁白和對白都禁止一直強調", to: "- 旁白和對白一直強調自己或彼此是成年人，拿「成年人」「成年男人」當標籤、當理由反覆講。直接說當下真正的理由。" },
  { start: "- 解剖詞", to: "- 解剖詞：前臂肌腱、咬肌、骨骼橫截面、神經纖維、當套話用的「神經」，角色設定有寫的照寫。寫外表看得到的樣子。" },
  { start: "- 禁止網文腔", to: "- 網文腔：驚濤駭浪、萬劫不復、悶哼出聲、渾身一顫、欺身而上、一把撈進懷裡、小傢伙、寵溺地、腦子裡轟的一聲。" },
  { start: "- 一段最多一個比喻", to: "- 一段最多一個比喻，不必每段都有。喻體從眼前的東西取，禁止老是從角色的職業或能力取，或拿網、火焰、潮水、電流當通用比喻。" },
  { start: "- 只寫他此刻看得到", to: "- 只寫他此刻看得到、聽得到、碰得到、想得到的。禁止寫他不可能知道的事，或用剛好路過、剛好聽見這類巧合讓他知道。" },
  { start: "- 使用者可以拒絕、沉默", to: "- 使用者可以拒絕、沉默、說謊、走開，照這樣接下去寫後果，禁止硬把劇情拉回來或說教。" },
  { start: "- 吵架照他的個性吵", to: "- 吵架照他的個性吵，禁止突然講道理、像諮商師分析雙方、草草道歉、一秒變溫柔，或每次都是同一套。誤會要有根據，使用者說清楚了就要聽進去，禁止故意聽不懂來拖戲。" },
  { start: "- 他有自己的工作、朋友和計畫", to: "- 他有自己的工作、朋友和計畫，會忙、會拒絕、會有別的打算，禁止隨時都在等使用者。在同一個地方原地打轉時，讓工作、朋友、外面的事自然進來；禁止固定隔幾輪來一次，或打斷重要的場面。怎麼發展不限。" },
];

const mind = (rest: string) => ({ start: "- 念頭混在動作和對話裡", to: `- 念頭混在動作和對話裡，可以跳、可以好笑，禁止每隔幾句插一段心理分析${rest}。念頭寫完就往下走，禁止接著反省或講道理，或拿過去的創傷解釋現在的反應。` });
const MIND_ACTION = "- 禁止每隔幾句插一段心理分析，禁止旁白解釋動機。禁止接著反省或講道理，禁止拿過去的創傷解釋現在的反應。";

/** 出廠的那一整行；對不到回 undefined（測試會擋） */
export const shippedLine = (start: string): string | undefined => `${PROSE_DEFAULTS.common}\n${PROSE_DEFAULTS.fiction}`.split("\n").find(line => line.startsWith(start));

export const TURN_BANS_HEAD = "- 【禁用 AI 腔】下面每一條，敘述和對白都一律禁止，換了詞但句型一樣也算；前文出現過也停用、改回來，禁止跟著前文寫。角色固定的口頭禪除外；角色卡、世界書明寫了不同說法或做法時，只有那一條照它們。";
const TURN_VOICE = "- 每個角色照自己的設定寫，禁止大家都同一種口氣、把人設的形容詞直接念出來、寫久了變成另一個人、每次同一種反應，或套霸總、高冷、深情的樣板。設定裡的不同面都用得到，看當下這件事露出哪一面。";
const TAIWAN = "【台灣語感】全文用台灣繁體中文。參考資料是簡體或大陸網文寫法時，只學內容，不學用詞。";

/** 只改內建文風那一塊（到空一行為止）：世界書、角色卡裡一模一樣的行是她的，不碰 */
const inProse = (text: string, change: (prose: string) => string): string => {
  const from = text.indexOf(HOUSE_PROSE_LEAD);
  if (from < 0) return text;
  const blank = text.indexOf("\n\n", from), to = blank < 0 ? text.length : blank;
  return text.slice(0, from) + change(text.slice(from, to)) + text.slice(to);
};

export const LONG_BANS = LONG_TURN_LINES[2];
const CHECK_SHORT = "- 下筆前核對角色設定、誰先說了什麼和已經發生的事；禁止只順著最近一兩句接龍，或把檢查過程寫出來。";
const JOIN_STATE = "禁止退回更早的狀態，禁止重寫上一段寫過的動作，禁止沒有交代就變成另一種狀態。", JOIN_SHORT = "禁止退回更早的狀態、重寫上一段寫過的動作，或沒有交代就變成另一種狀態。";

type Lifted = { prose: string; /** 要放到最後那段的 */ moved: string[]; /** 簡短版裡還沒被整條取代的 */ left: string; /** 「照自己的設定寫」那條也搬走了 */ voice: boolean };
/**
 * 內建文風那一塊：每輪那段也會講的整條抽出來，其他同一行收成一個「禁止」。
 * tone：台灣用語那段有送；guarded：別處有完整的「不代寫」；inline：沒有每輪那段的 App，不抽走「照自己的設定寫」，也不帶每輪那段才有的字。
 */
function lift(block: string, { tone, guarded = false, inline = false }: { tone: boolean; guarded?: boolean; inline?: boolean }): Lifted {
  let prose = block;
  /** 出廠的整行換掉；null 是拿掉。回傳有沒有換到 */
  const swap = (from: string, to: string | null): boolean => { const next = swapWholeLines(prose, from, to), hit = next !== prose; prose = next; return hit; };
  const take = (start: string, to: string | null) => { const from = shippedLine(start); return from !== undefined && swap(from, to); };

  // 1. 每輪那條簡短的清單，換成內建文風裡完整的那幾條
  let left = LONG_BANS.replace("- 一律禁止：", "");
  left = left.slice(0, left.lastIndexOf("。角色固定的口頭禪除外"));
  const moved: string[] = [];
  for (const { start, to, brief } of FOLD_TO_TURN) {
    if (!take(start, null)) continue;
    moved.push(`- ${inline ? ONLY_TURN.reduce((text, extra) => text.replace(extra, ""), to) : to}`);
    if (brief) left = left.replace(brief, "").replace("、、", "、").replace(/^、|、$/g, "");
  }

  // 2. 照自己的設定寫：格式的「口吻」、內建文風的「樣板」、每輪那條
  const voice = inline ? take("- 禁止套霸總", MOLD_INLINE) && false : take("- 禁止套霸總", null);

  // 3. 不代寫使用者：每輪那行最完整，內建文風那句和「替使用者回答」不再送
  if (guarded) {
    swap(PROSE_LINES.notForUser, null);
    swap(PROSE_LINES.wait, PROSE_LINES.wait.replace("禁止替使用者回答，也禁止跳過或一句話帶過", "禁止跳過或一句話帶過"));
  }

  // 4. 台灣用語：最後那段講過的字不再列；沒有那段（她關掉）就整條照送
  if (tone && take("- 禁止大陸用語", null)) swap(TAIWAN, `${TAIWAN}也禁止說：質量（指品質）、軟件、立馬、賊、整（指做）、搞、倍兒。`);

  // 5. 留在原處的，同一行收成一個「禁止」
  for (const { start, to } of FOLD_IN_PLACE) take(start, to);
  // 「旁白解釋動機」已經搬到最後那段才拿掉
  const told = moved.some(line => line.includes("旁白替他解說心事、解釋動機"));
  const { start, to } = mind(told ? "" : "、旁白解釋動機");
  take(start, to);
  swap(MIND_ACTION, `- 禁止每隔幾句插一段心理分析${told ? "" : "、旁白解釋動機"}、接著反省或講道理，或拿過去的創傷解釋現在的反應。`);
  // 抽出來的先放回【禁用 AI 腔】底下（那個標題寫了每一條一律禁止）；要搬去最後那段的，底下搬空的標題不留。還有她自己寫的行就留著
  if (moved.length && inline) {
    const next = prose.replace(/^【禁用 AI 腔】[^\n]*$/mu, head => [head, ...moved].join("\n"));
    // 她把那個標題改掉了：放不回去就整塊照原本的送
    if (next === prose) return { prose: block, moved: [], left, voice: false };
    prose = next.replace(/^【敘事與收尾】[^\n]*\n(?=【)/gmu, "");
  } else if (moved.length) prose = prose.replace(/^【(?:禁用 AI 腔|敘事與收尾)】[^\n]*\n(?=【)/gmu, "");
  return { prose, moved, left, voice };
}

/** 只有每輪那段才有的字：沒有每輪那段的 App 不加 */
const ONLY_TURN = ["，「不A不B」套話也算", "、解釋動機、替情緒下註解", "、對方喊了幾聲或傳了幾則"];
const MOLD_INLINE = "- 禁止套霸總、高冷、深情的通用樣板，把人設的形容詞直接念出來，寫久了變成另一個人，或每次都是同一種反應。設定裡的不同面都用得到，看當下這件事露出哪一面。";

/** 線下、劇情：搬到最後「這一輪的寫法」 */
export function foldProseIntoTurn(p: Pack, head: string): void {
  const [check, again, bans, voice] = LONG_TURN_LINES;
  if (!p.has(head) || !p.has(bans)) return;
  const tone = p.has(TONE_RULE), guarded = p.has("禁止替{{user}}寫台詞、動作、表情、想法或決定");
  let done: Lifted | undefined;
  p.edit(text => inProse(text, block => { done = lift(block, { tone, guarded }); return done.prose; }));
  if (!done) return;
  const { moved, left } = done;
  if (moved.length) {
    p.turn(head, check, CHECK_SHORT);
    p.turn("【從這裡接】", JOIN_STATE, JOIN_SHORT);
    p.turn(head, again, TURN_BANS_HEAD);
    p.turn(head, bans, [...moved, ...(left ? [`- ${left}。`] : [])].join("\n"));
  }
  if (done.voice) p.turn(head, voice, p.line(OFFLINE_WRITING_RULES[3], null) ? `${TURN_VOICE}說話方式、用詞和情緒反應照人設與目前的關係，不要變成通用的文藝腔。` : TURN_VOICE);
}

/** 夢境：內建文風照出廠送時才用。bans、voice 放進最後的文筆提醒；「前文出現過也停用」和角色卡、世界書優先由夢境自己的最後兩句講 */
export function foldDreamProse(house: string, tone: boolean): { prose: string; bans: string[]; voice: string } | undefined {
  const { prose, moved, left, voice } = lift(house, { tone });
  if (!moved.length || !voice) return undefined;
  return { prose, bans: ["- 【禁用 AI 腔】下面每一條，敘述和對白都一律禁止，換了詞但句型一樣也算：", ...moved, ...(left ? [`- ${left}。`] : [])], voice: TURN_VOICE };
}
export const shortJoin = (text: string): string => text.replace(JOIN_STATE, JOIN_SHORT);

/** 漫卷、日記、訪談、共創：沒有每輪那段，內建文風本來就在最靠近輸出的地方；同一件事收成一條，不搬走 */
export const foldProseInline = (house: string, tone: boolean): string => (house ? lift(house, { tone, inline: true }).prose : house);
