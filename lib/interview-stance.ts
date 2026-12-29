// 在場：摘要寫誰答應了一件事，跟實錄對不對得上。只看字，不打 API。
// 照順序看他每一句，記住他對「這件事」最後是答應還是拒絕；短答（好、不行）先看是在回哪一題。
// 看不出來時：沒拒絕過的當作沒拒絕（承諾照留）；已經拒絕過的，要明白答應同一件事才算改口。
import { factsConflict } from "./memory-same-thing";
import { answerOf, canon, PERSON, sharedLength, sharesMatter, withoutDates } from "./memory-stance";
import type { InterviewMessage } from "./interview-magazine-types";

type Stance = "yes" | "no" | "";
/** 這一小句講的是這件事、別件事，還是沒說是哪件（「好」「我不答應」） */
type Topic = "same" | "other" | "none";
/** names＝本人以外的人；self＝本人的名字 */
type Who = { names: string[]; self: string };

/** 不算話題的字：拿掉之後沒剩，就是沒說在講哪件事 */
const FILLER = /主持人|早就|早已|我們|你們|他們|她們|咱們|自己|這樣|那樣|這麼|那麼|怎麼樣|怎麼|怎樣|什麼|為何|如何|事情|時候|到時|絕對|根本|完全|肯定|一定|當然|其實|現在|目前|最後|最終|後來|然後|還是|所以|既然|如果|不過|但是|可是|雖然|就算|可以|可能|恐怕|大概|應該|可惜|願意|答應|同意|拒絕|考慮|決定|打算|承諾|改變|主意|心意|想法|確定|回答|答案|覺得|後悔|反悔|算了|算數|當我|收回|休想|免談|才怪|想得美|剛剛|剛才|之前|原本|本來|原先|當初|一開始|一起|一塊|一下|邀約|邀請|請求|要求|提議|堅持|期待|希望|拜託|失望|開心|難過|生氣|猶豫|心裡|聽到|感覺|意願|空|時間|興趣|辦法|準備|只好|必須|無法|不得|[做辦]不[到來]|說了算|[我你妳您他她它咱那這個間件次場事的地得了著過嗎呢吧啊呀喔哦啦嘛耶欸囉唷是並非有在就才都也還再又只真很太蠻滿更不沒未別要會能想肯敢說講問哪誰幾為讓陪跟和與去來走好行嗯對可吃得成免回恕給]/g;
/** 客套話不是答案：「不好意思，我不去」 */
const POLITE = /不好意思|對不起|抱歉|謝謝|謝了|感謝|不客氣|沒關係|辛苦了?|別再?[問催]了?/g;
/** 主持人改提另一件事 */
const PROPOSAL = /先|改|要不(?!要)|不如|不然|至少|換|如果|那(?![天時間麼個件次場])/;

const SUPPOSED = /如果|(?<![主重只])要是|除非|假如|萬一|倘若/;
const PAST = /(?:本來|原本|原先|以前|之前|當初|曾經|一開始|起初)(?!就)/;
const NEVER = /休想|別想|想得美|免談|門都沒有|饒了我|[作做]夢|才怪|(?:別|不要|不用)(?:以為|指望|期待)|難道/;
const RHETORICAL = /怎麼(?:可能|會)|哪(?:可能|會|敢)|誰(?:要|想|肯)|憑什麼|何必|幹[嘛麻]/;
/** 兩個否定，意思是會去 */
const MUST = /(?:沒辦法|無法)不|不.{1,10}[又還]能怎|不(?:會|能|可能|可以|該|敢)不(?![要了])|不得不|沒有?(?:什麼|理由|道理)不|非.{1,10}不可|不(?!行).{1,10}?(?:也|就)?不行$|(?:不|沒|無法).{0,10}?(?:也|還是|仍|照樣)(?:得|會|要|只好|必須|願意)|(?:不|無法|沒辦法).{0,3}(?:拒絕|反對|介意|排斥|反悔|後悔|推辭|抗拒|忘|錯過|失約|爽約|缺席|食言)|不.{1,10}(?:會|才)(?:後悔|可惜|遺憾)|拒絕不了|[忍免少推逃躲]不了/;
/** 兩個否定，只說「不是不願意」；或還沒決定；或只是嫌太早 */
const UNDECIDED = /(?:不是|沒有?|沒說|並非)(?:真的|說|故意)?(?:不(?!是)|拒絕)|不怕|不知道|不確定|不曉得|不清楚|不一定|不見得|說不定|不(?:想|要|會|能)[太這那]麼?(?![想要])|(?:(?<!不|不會|不用)考慮|想想|想一[想下]|再說|再看)(?!.*(?:不|算了))/;
const REFUSES = /不(?:太|是很|怎麼|再|打算|準備|可能|敢|肯|願|想|要|會|能|去|來|行|可以|答應|同意|接受|考慮|參加|奉陪|用|必|陪|跟|和|帶|幫|給|讓|了)|拒絕|沒辦法|無法|沒有?(?:那個|這個|什麼)?(?:空|時間|興趣|打算|意願|想法)|走不開|來不及|懶得|(?:並非|絕非|並?不是|沒有?說過?|沒有?|從沒|未)(?:真的|很|有)?(?:想|要|願意|答應|同意|肯|會|打算)|別去|算了|[去來走辦做到]不[了到來]/;
const REVERSED = /反悔|改變主意|當我沒說|收回|不算數|(?:說的|剛才的?|剛剛的?)不算/;
const COMMITS = /答應|同意|願意|一定|決定|可以|沒問題|[說約講]好|就(?:去|來|陪|跟)|也?[會要得](?:去|來|陪|跟|和|帶|一起)|想(?:去|跟|陪|和)|去吧|走吧|好[啊吧的呀啦]|陪[你妳]|[你妳]說了算|[聽依][你妳]/;
const SAYS = /[說講問喊回]/;

const clausesOf = (text: string): string[] => text.replace(POLITE, "").split(/[，,、；;：:～~…—\s]|(?<![不])但是?|可是|不過|而且|所以|因為/).map(part => part.replace(/[^\p{L}\p{N}?？]/gu, "")).filter(part => part.replace(/[?？]/g, ""));
const sentencesOf = (text: string): string[] => text.match(/[^。！？!?\n]+[。！？!?]*/g) ?? [];
const isQuestion = (text: string): boolean => /[?？]/.test(text) || /嗎$|(.)[不沒]\1/.test(text);
/** 「不行不行」說兩次還是不行，不是「行不行」 */
const once = (text: string): string => text.replace(/([不沒][\u4e00-\u9fff])\1+/g, "$1");
const escaped = (name: string): string => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

class Matter {
  private readonly matter: string;
  private readonly text: string;
  private readonly tail: string;
  private readonly enough: number;
  private readonly people: RegExp | null;
  private readonly others: RegExp;

  constructor(raw: string, private readonly who: Who) {
    const all = [...who.names, who.self].filter(Boolean).sort((a, b) => b.length - a.length).map(escaped);
    this.people = all.length ? new RegExp(all.join("|"), "g") : null;
    this.others = new RegExp(`(?:${[...who.names.filter(Boolean).map(escaped), "[你妳您的]", PERSON.source].join("|")})+`, "g");
    this.matter = raw;
    this.text = canon(withoutDates(raw).replace(/[|了]/g, ""));
    this.enough = Math.min(3, this.text.length);
    this.tail = (this.people ? this.text.replace(this.people, "") : this.text).replace(FILLER, "").slice(-2);
  }

  /** 「道歉」的「道」：「不道歉」「就道歉」看得出答不答應 */
  private get verbs(): string[] { return [this.text[0], this.tail[0]].filter(Boolean); }

  /** 太短的事分不出是不是同一件 */
  get known(): boolean { return this.enough >= 2; }

  rest(clause: string): string {
    const plain = canon(withoutDates(this.people ? clause.replace(this.people, "") : clause).replace(/\|/g, "")).replace(/[?？]/g, "").replace(NEVER, "");
    return [...plain.replace(FILLER, "")].filter(char => !this.text.includes(char)).join("");
  }

  topic(clause: string): Topic {
    const said = canon(clause), shared = sharesMatter(this.text, said), rest = this.rest(clause);
    const named = this.tail.length === 2 && said.includes(this.tail);
    if (named || (shared && (!rest || sharedLength(this.text, said) >= this.enough))) {
      // 「陪你去看」一樣，看的是電影不是房子；日期兩邊都說了卻不同天：都不是同一件
      if ((!named && rest) || factsConflict(clause, this.matter)) return "other";
      return !rest || sharedLength(this.text, said) >= this.enough ? "same" : "other";
    }
    return rest ? "other" : "none";
  }

  /** 說的是別人：「他不想去」「你自己去吧」 */
  aboutOther(clause: string): boolean {
    if (/[你妳]說了算/.test(clause)) return false;
    // 前面是「跟、陪、答應」這些字的，是對象，不是在說他
    const hits = [...clause.matchAll(this.others)].filter(hit => /[^的]/.test(hit[0]) && !/(?:[跟和陪幫替與找約給送帶載接等聽隨依想見]|答應|同意|拒絕|為了)$/.test(clause.slice(0, hit.index)));
    const last = hits.at(-1);
    // 在最後面的也是對象：「我原諒你了」
    if (last && /^[了的吧啊呀喔啦嘛]*$/.test(clause.slice(last.index + last[0].length)) && last.index > 0) return false;
    return Boolean(last) && !clause.slice(last!.index + last![0].length).includes("我");
  }

  /** 這一小句是答應還是拒絕 */
  stance(raw: string, topic: Topic): Stance {
    const clause = once(raw.replace(/[?？]/g, ""));
    if (/(.)[不沒]\1/.test(clause) || (/希望/.test(clause) && !/不希望/.test(clause)) || /的話$/.test(clause) || (PAST.test(clause) && !/說過/.test(clause))) return "";
    const negated = /[不沒別]/.test(clause.replace(/難道/g, ""));
    if (RHETORICAL.test(clause)) return /[不沒]/.test(clause.replace(RHETORICAL, "")) ? "yes" : "no";
    if (NEVER.test(clause)) return /才怪|難道/.test(clause) && negated ? "yes" : "no";
    if (UNDECIDED.test(clause)) return "";
    if (MUST.test(clause)) return "yes";
    if (REFUSES.test(clause) || this.verbs.some(verb => clause.includes(`不${verb}`))) return "no";
    if (topic === "none" && answerOf(clause)) return answerOf(clause) as Stance;
    if (negated && topic !== "other") return "";
    return COMMITS.test(clause) || this.verbs.some(verb => clause.replace(/^那?我/, "") === verb || clause.includes(`就${verb}`) || clause.includes(`會${verb}`)) || (topic === "same" && !this.rest(clause)) || /^(?:那?我)?就?(?:去|來|走|會|要)$/.test(clause) ? "yes" : "";
  }

  /**
   * 那一句短答是在回哪一題：往前找最近一個有說是什麼事的問題。unsure＝題目提過這件事，最後問的看不出來。
   * willing＝最後問的是要不要去，不是「看房子的時候會挑剔嗎」「會不會反悔」
   */
  asked(before: InterviewMessage[], mine: (message: InterviewMessage) => boolean): { topic: Topic | "unsure"; negative: boolean; willing: boolean } {
    let willing: boolean | null = null;
    for (const message of [...before].reverse()) {
      const clauses = sentencesOf(message.content).flatMap(clausesOf);
      const topics = clauses.map(clause => this.topic(clause));
      const same = topics.lastIndexOf("same");
      if (mine(message)) {
        if (same >= 0) return { topic: "same", negative: false, willing: willing ?? true };
        continue;
      }
      const last = clauses.at(-1) ?? "";
      willing ??= !/[反後]悔|平[常時]|別人|以前/.test(last) && (!this.rest(last) || COMMITS.test(last));
      const polar = clauses.filter((clause, i) => topics[i] !== "other" && (/[你妳您]/.test(clause) || !this.who.names.some(name => name && clause.includes(name)))).map(clause => this.stance(clause, "same")).filter(Boolean);
      const negative = polar.at(-1) === "no";
      const turned = clauses.some((clause, i) => i > same && topics[i] === "other" && PROPOSAL.test(clause));
      if (turned) return { topic: "other", negative, willing };
      if (same >= 0) return { topic: topics.at(-1) === "other" ? "unsure" : "same", negative, willing };
      if (topics.at(-1) === "other") return { topic: "other", negative, willing };
    }
    return { topic: "none", negative: false, willing: willing ?? true };
  }
}

/** 別人說的話，連引號裡的一起拿掉；「我跟他說：『我不去』」是自己說的，留著 */
function ownWords(sentence: string, matter: Matter): string {
  return sentence.replace(/([^，,「『“」』”]*)[，,：:\s]*[「『“]([^」』”]*)[」』”]/g, (whole, lead: string) => SAYS.test(lead.slice(-2)) && matter.aboutOther(lead) ? "" : whole);
}

/** 實錄裡他對這件事最後的意思是拒絕 */
export function endedRefusing(raw: string, transcript: InterviewMessage[], mine: (message: InterviewMessage) => boolean, who: Who): boolean {
  const matter = new Matter(raw, who);
  if (!matter.known) return false;
  let state = "" as Stance;
  transcript.forEach((message, index) => {
    if (!mine(message)) return;
    const asked = matter.asked(transcript.slice(0, index), mine);
    /** 問的是「如果下雨呢」：答的不去只是那種情況 */
    const supposed = SUPPOSED.test(transcript.slice(0, index).reverse().find((item) => !mine(item))?.content ?? "");
    /** 這一則裡剛才講到哪件事；asking＝是他自己提的問題，後面的短答就是在回它 */
    let near: { topic: Topic; asking: boolean } | null = null;
    // 引號裡可能有句號：先拿掉別人說的，再分句
    for (const sentence of sentencesOf(ownWords(message.content, matter))) {
      if (SUPPOSED.test(sentence)) continue;
      const clauses = clausesOf(sentence);
      const asking = isQuestion(once(clauses.at(-1) ?? "")) || /[?？]/.test(sentence);
      let reported = false;
      clauses.forEach((raw, at) => {
        // 「我不去，好嗎？」「不去可以嗎」：是在說不去，只是語氣軟
        const clause = raw.replace(/(?<=.)(?:好|可以|行)嗎[?？]*$/, "");
        const softened = clause !== raw || (at < clauses.length - 1 && /^(?:好|可以|行)嗎/.test(clauses[at + 1]));
        const topic = matter.topic(clause);
        const other = matter.aboutOther(clause) || (reported && !clause.includes("我"));
        if (other) {
          reported ||= SAYS.test(clause);
          return;
        }
        let stance = matter.stance(clause, topic);
        if (asking && (at === clauses.length - 1 || stance === "yes") && !(RHETORICAL.test(clause) && topic === "same")) {
          if (!(softened && stance === "no")) {
            if (topic !== "none") near = { topic, asking: true };
            return;
          }
        }
        if (topic === "same") {
          near = { topic, asking: false };
          if (stance === "no" && state === "yes" && supposed) return;
          // 拒絕過了，只說「在陽台看就可以」：不算答應原本那件
          if (stance === "yes" && state === "no" && matter.rest(clause) && !/答應|同意|願意|[會要去陪]/.test(clause)) return;
          state = stance || state;
          return;
        }
        if (topic === "other") {
          if (stance && near?.topic !== "same") near = { topic, asking: false };
          return;
        }
        if (REVERSED.test(clause) && !near) {
          near = { topic: "same", asking: false };
          state = "no";
          return;
        }
        if (near?.asking || near?.topic === "same") {
          if (near.topic === "same") state = stance || state;
          return;
        }
        // 「你真的不去？」「對」是不去；回「不會」「沒有」是說沒有不願意，看不出來
        if (asked.negative && /^(?:對|是|嗯|沒錯|真的|確定)/.test(clause) && stance !== "no") stance = "no";
        else if (asked.negative && /^(?:不會|沒有)[啊呀喔哦啦的]?$/.test(clause)) stance = "";
        if (!asked.willing && (state === "yes" || /^(?:不會|沒有|不是)/.test(clause))) return;
        if (stance === "yes" && !near && asked.topic === "same" && (asked.willing || /答應|願意|去|陪/.test(clause))) state = "yes";
        if (stance === "no" && (asked.topic === "same" || (asked.topic === "unsure" && state !== "yes"))) state = "no";
      });
    }
  });
  return state === "no";
}
