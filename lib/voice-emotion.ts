// lib/voice-emotion.ts — 劇情、漫卷：旁白已經寫明這句話是用什麼聲音說的，才告訴語音服務；其他一律不指定。
//
// MiniMax 官方文件：不傳 voice_setting.emotion 時，模型會照文字自己選最自然的，指定了就照指定的唸。
// 以前整批指定 calm、happy 聽起來很假，所以寧可少帶：
// - 只看緊貼著這句對白的那一句旁白，而且要在同一個小句裡寫著「怎麼說」（生氣地說、哽咽著說、聲音裡帶著怒氣）
// - 「笑著說」「低聲說」「輕聲說」不指定：苦笑、冷笑、逗人都叫笑著；服務沒有「低聲」，calm 又太平
// - 有否定、假裝、忍住、像是這類字，或同時寫了兩種，就不指定
export type VoiceEmotion = "angry" | "sad" | "fearful" | "disgusted" | "surprised" | "happy" | "whisper";

/** self：這幾個詞本身就是在出聲；manner：後面要接說話的動詞，或同一小句裡寫著聲音、語氣 */
const WORDS: ReadonlyArray<readonly [VoiceEmotion, RegExp | null, RegExp | null]> = [
    ["angry", /怒吼|怒喝|怒斥|怒道|怒聲|厲聲|咆哮/, /生氣|憤怒|惱怒|惱火|暴怒|怒氣|怒意|怒火|火氣/],
    ["sad", /哽咽|抽噎|抽泣|啜泣|哭腔|泣不成聲/, /哭著|難過|傷心|悲傷/],
    ["fearful", null, /害怕|驚恐|恐懼|惶恐|驚慌/],
    ["disgusted", null, /厭惡|嫌惡/],
    ["surprised", /驚呼|驚叫/, /驚訝|吃驚|詫異|震驚/],
    ["happy", /歡呼/, /大笑著|開心|高興|興奮|雀躍|歡快/],
    ["whisper", /耳語|悄聲|氣音|壓低(?:了)?(?:聲音|嗓音|嗓子|音量)/, /耳邊/],
];
const SAID = /(?:說道|問道|答道|喊道|叫道|罵道|回道|說|問|喊|叫|罵|答|回答|開口)(?![話法的過起到服明不])/;
const VOICE = /聲音|嗓音|嗓子|語氣|口氣|聲線|語調/;
/** 說不準的：沒有、假裝、忍住、像是、差點、開玩笑 */
const UNSURE = /[沒不未別無非]|假裝|裝作|裝出|故作|佯|忍|壓下|壓住|似乎|好像|像是|彷彿|差點|以為|玩笑|打趣|逗|撒嬌|苦笑|冷笑/;

/** 一個小句寫明了哪種聲音 */
function inClause(clause: string): VoiceEmotion[] {
    return WORDS.flatMap(([emotion, self, manner]) => {
        if (self?.test(clause)) return [emotion];
        const found = manner?.exec(clause);
        if (!found) return [];
        const rest = clause.slice(found.index + found[0].length), said = SAID.exec(rest);
        // 中間又換了一個人（他生氣她說…）就不是在寫這句怎麼說
        const spoken = said !== null && said.index <= 8 && !/[他她你妳我]/.test(rest.slice(0, said.index));
        return spoken || (emotion !== "whisper" && VOICE.test(clause)) ? [emotion] : [];
    });
}
/** 一句旁白：寫明一種就回那種，寫了兩種是 "mixed"，沒寫是 null */
function inSentence(sentence: string): VoiceEmotion | "mixed" | null {
    const found = new Set(sentence.split(/[，,、：:]/).flatMap(inClause));
    return found.size > 1 || (found.size === 1 && UNSURE.test(sentence)) ? "mixed" : [...found][0] ?? null;
}
const END = /[。！？!?；;…\n]+/;

type Quote = { start: number; end: number };
/** 一句對白旁邊寫的：前面用冒號、逗號帶出來的那一句，和後面緊接著的那一句 */
function besideQuote(source: string, quote: Quote, before: Quote | undefined, after: Quote | undefined): VoiceEmotion | "mixed" | null {
    const lead = source.slice(before?.end ?? 0, quote.start).trimEnd();
    const trail = source.slice(quote.end, after?.start ?? source.length).split("\n")[0];
    const sentence = trail.split(END)[0];
    // 後面那句用冒號帶出下一句對白：講的是下一句
    const own = sentence === trail && /[：:]\s*$/.test(sentence) ? "" : sentence;
    const found = [/[：:，,]$/.test(lead) ? inSentence(lead.split(END).pop() ?? "") : null, inSentence(own)].filter(item => item !== null);
    return new Set(found).size > 1 ? "mixed" : found[0] ?? null;
}

/**
 * 每一句對白要帶的情緒，同一組（groups 一樣的）都一樣。一組只合成一次，所以要第一句就寫明、其他句沒有寫別的才帶。
 */
export function quoteVoiceEmotions(source: string, quotes: readonly Quote[], groups: readonly number[]): Array<VoiceEmotion | undefined> {
    const own = quotes.map((quote, i) => besideQuote(source, quote, quotes[i - 1], quotes[i + 1]));
    return quotes.map((_, i) => {
        const first = own[groups.indexOf(groups[i])];
        const same = own.every((item, j) => groups[j] !== groups[i] || item === null || item === first);
        return first && first !== "mixed" && same ? first : undefined;
    });
}

type Frame = { text: string; speaker?: string; sourceMessageId?: string; sourceFrameIndex?: number };
/**
 * 漫卷的一幕對白：看同一則回覆裡緊接在前面那幕旁白的最後一句，而且寫的是說話的這個人。
 * otherPronoun：旁白裡叫她「她」或「他」，那不是在說角色
 */
export function frameVoiceEmotion(frames: readonly Frame[], target: Frame, otherPronoun?: string): VoiceEmotion | undefined {
    if (!target.speaker || !target.sourceMessageId || !target.sourceFrameIndex) return undefined;
    const before = frames.find(item => item.sourceMessageId === target.sourceMessageId && item.sourceFrameIndex === target.sourceFrameIndex! - 1);
    if (!before || before.speaker) return undefined;
    const sentence = before.text.trim().split(END).filter(item => item.trim()).pop()?.trim() ?? "";
    const pronoun = /^[他她]/.exec(sentence)?.[0];
    if (!sentence.startsWith(target.speaker) && (!pronoun || pronoun === otherPronoun)) return undefined;
    const found = inSentence(sentence);
    return found && found !== "mixed" ? found : undefined;
}
