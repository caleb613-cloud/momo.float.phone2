// lib/quoted-speech.ts — 這對引號是不是真的在說話。「他口中的「老地方」」是敘述裡引用的詞：不上對白色、不放播放鍵、不朗讀。
// 只有很像引用時才算；拿不準一律照舊當對白（真的台詞不能掉播放鍵）。只看引號前後幾個字，不重掃整篇。純函式。

/** 引用的詞最多幾個字 */
const MAX_WORD = 10;
/** 裡面有句讀、破折號、拖長音，或帶 Markdown、HTML、巢狀「」：照舊 */
const SENTENCE = /[。！？!?…～~—–―，,、；;：:．.\n*_`<>「」]/;
/** 整句只是應聲，或句尾是語氣詞：是說出口的話 */
const UTTERED = /^[嗯啊哦喔噢欸誒唉哎哼呵哈嘿嗨喂呃唔咦哇呀好行]+$|[嗎呢吧啊啦喔哦呀耶嘛欸唄囉嘍]$/;
/** 引號要直接黏在字後面 */
const STUCK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}A-Za-z0-9]$/u;
/** 前面是說話的動詞（知道、小說、名叫這類不算） */
const SPEAKING = /(?:(?<![知味街軌頻管地赫通力公])道|(?<![小傳聽假雖據遊])說|(?<![訪學疑])問|(?<![收挽拿返撤來])回|(?<![名喚])叫|(?<!微)笑|[喊答吼嚷罵唸念哼嘆勸催應]|開口|輕聲|低聲|小聲|沉聲|柔聲|大聲|嘀咕|嘟囔|呢喃|喃喃|補充|提醒|解釋|交代|回覆|吐出|出聲|表示)(?:了|著|過|起)?(?:[一兩幾]?[聲句]|道|說)?$/;
/** 前面這些字帶出的是名稱、字樣 */
const NAMING = /(?:所謂|知道|[這那][本部首間家張塊]|[的是成為當作做算個這那和與及]|[叫稱][他她它你妳我]?(?:之)?(?:做|作|為)?|寫(?:著|了|上|有|的是)|[印刻貼掛標繡](?:著|了|上|有)|名為|名叫|兩字|二字|備註|存成|改成|取名)$/;
/** 後面馬上點明它是一個詞、一種稱呼，或接「的」：「情侶」這個詞、「哥哥」兩個字。光是後面接著字不算，那常常是台詞後面接動作 */
const NAMED_AFTER = /^(?:的|之[類稱名]|[一二兩三四五六七八九十幾]個?字|[這那](?:[一二兩三四五六七八九十幾]?個|種)?(?:字|詞|稱呼|稱謂|名字|名稱|外號|綽號|說法|頭銜|身分|標籤|關係))/;

/** text 裡 start（上引號）到 end（下引號之後）這一對，是敘述裡引用的詞就回 true */
export function isQuotedReference(text: string, start: number, end: number): boolean {
  // 每個引號都會進來：長的直接走，不切字串
  if (end - start - 2 > MAX_WORD * 2) return false;
  const word = text.slice(start + 1, end - 1).trim();
  if (!word || Array.from(word).length > MAX_WORD || SENTENCE.test(word) || UTTERED.test(word)) return false;
  const before = text.slice(Math.max(0, start - 12), start).replace(/[*~_]+$/, "");
  if (!STUCK.test(before) || SPEAKING.test(before)) return false;
  const after = text.slice(end, end + 8).replace(/^[*~_]+/, "");
  return NAMED_AFTER.test(after) || NAMING.test(before);
}
