// lib/core-safety.ts — 核心記憶的程式保底：上一版寫著的過敏、不能吃的、慢性病、長期用藥，模型漏寫時把原句補回去。
// 只補長期記憶還有根據的；更正過、收回、後來說沒有的不補。不打 API。
const ILLNESS: ReadonlyArray<readonly [name: string, said: RegExp]> = [
    ["氣喘", /氣喘|哮喘/], ["糖尿病", /糖尿病|血糖(?:過高|偏高|高)/], ["高血壓", /高血壓|血壓(?:過高|偏高|高)/], ["低血壓", /低血壓|血壓(?:過低|偏低|低)/], ["低血糖", /低血糖|血糖(?:過低|偏低|低)/],
    ["心臟病", /心臟病|心臟(?:不好|有問題)|心律不整/], ["癲癇", /癲癇/], ["蠶豆症", /蠶豆症/], ["乳糖不耐", /乳糖不耐/], ["貧血", /貧血/], ["甲狀腺", /甲狀腺/], ["痛風", /痛風/], ["血友病", /血友病|凝血/],
    ["腎臟病", /腎臟病|洗腎|腎(?:不好|衰竭)/], ["肝病", /[BC]型?肝炎|肝硬化/i], ["紅斑性狼瘡", /紅斑性?狼瘡/], ["類風濕", /類風濕/], ["慢性病", /慢性(?:病|疾病|胃炎|腎|肝|支氣管)/], ["癌", /癌/], ["憂鬱症", /憂鬱症|躁鬱症|焦慮症|恐慌症/],
];
/** 會好的：感冒、受傷、經期，和只說這陣子的（「對感冒藥過敏」是一直的） */
const PASSING = /感冒(?!藥)|發燒|受傷|扭傷|骨折|燙傷|傷口|經期|生理期|月經|拉肚子|腸胃炎|拔牙|智齒|手術|開刀|術後|宿醉|嘴破|喉嚨痛|咳嗽|暫時|這幾天|這陣子|這週|今天|昨天|明天|剛剛/;
const NOT_FOOD = /^(?:虧|醋|苦|驚|力|香|豆腐|完|飽|太|到|下|了|的|不)/;
/** 一樣東西跟這些字寫在同一小句：講的就是這件事 */
const ABOUT_SAFE = /過敏|(?<!不)不能(?!不)|不可以?|不行|不吃|不喝|不碰|避開|忌|禁|疹|休克|發作|不適|會癢|腫|會喘|喘不過|呼吸困難/;
const DENIES = /(?:沒有?|不是|不會|不再|並非|其實不)(?:在)?(?:對|會)?[^，。；！？\n]{0,10}過敏|不(?:會|再)[^，。；！？\n]{0,6}(?:腫|疹|癢|(?<![氣哮])喘)|(?:可以|能|敢)(?:再)?[吃喝碰]|(?:已經|都)?(?:好了|痊癒|康復)|停藥|不用(?:再)?吃藥/;
/** 「沒有氣喘」；「氣喘最近沒有發作」不是說沒有 */
const noIll = (clause: string, said: RegExp) => new RegExp(`(?:沒有?|不是)(?:得過?|罹患|什麼)?(?:${said.source})`, said.flags).test(clause);

const clean = (item: string) => item.replace(/(?:因為|所以|不然|否則|以免|免得|隔天|之後|會).*$/, "").replace(/^(?:所有的?|任何|各種|含有?|有|帶|到|的|很|非常|嚴重|重度|輕微|輕度)+|(?:類的?(?:東西|食物)?|製品|之類的?|等等?|的?(?:東西|食物))$/g, "").trim();
const split = (text: string) => text.split(/[、和跟與及或]|還有|以及/).map(clean).filter(item => item.length >= 1 && item.length <= 10);

type Fact = { item: string; said: RegExp | null; allergy?: boolean };

/** 常見的過敏原：名字前面黏著人名、副詞也認得出來 */
const ALLERGEN = /海鮮|甲殼類?|蝦|螃蟹|蟹|貝類|魚|花生|堅果|核桃|腰果|杏仁|芝麻|牛奶|乳製品|奶類|雞蛋|蛋|小麥|麩質|麵粉|黃豆|大豆|芒果|奇異果|鳳梨|草莓|水蜜桃|酒精|花粉|塵蟎|灰塵|黴菌|貓毛|狗毛|動物毛|羽毛|乳膠|金屬|盤尼西林|青黴素|阿斯匹靈|止痛藥|抗生素|麻醉藥?|感冒藥|蜂毒|蜜蜂/g;
/** 不是在講某樣東西的過敏 */
const SPECIAL: ReadonlyArray<readonly [name: string, said: RegExp]> = [
    ["過敏性鼻炎", /過敏性鼻炎|鼻子?(?:容易|會|有點?|常常?)?過敏/], ["過敏性結膜炎", /過敏性結膜炎|眼睛(?:容易|會|有點?|常常?)?過敏/], ["過敏性皮膚炎", /(?:過敏|異位)性皮膚炎|皮膚(?:容易|會|有點?|常常?)?過敏/],
    ["過敏體質", /過敏(?:的|性)?體質|(?<![鼻子眼睛皮膚])容易過敏/],
];
const FILLER = /[她他我你妳]們?|自己|從小|天生|一直|其實|本來|原來|好像|也|就|都|還|說|有|是|的|很|非常|特別|嚴重|重度|輕微|輕度|會|對|吃|喝|碰到?/;
const SYMPTOM = /(?:吃|喝|碰|聞)到?([^，。；！？\n]{1,8}?)(?:喉嚨|嘴唇?|嘴巴|舌頭|臉|眼睛|皮膚|全身|身體)?(?:就|都)?會[^，。；！？\n]{0,4}?(?:過敏|腫|疹|休克|癢|喘|呼吸困難)/g;
const withoutNames = (text: string, people: readonly string[]) => [...people].filter(Boolean).sort((a, b) => b.length - a.length).reduce((rest, name) => rest.split(name).join("｜"), text);

/** 「海鮮過敏」「有嚴重的花生過敏」「對花生過敏」：過敏前面講的是哪些東西 */
function allergens(clause: string, people: readonly string[]): string[] {
    const parts = clause.split(/過敏(?!性|的?體質|藥|原|源|反應|科|針)/).slice(0, -1);
    return parts.flatMap(part => {
        const to = /對([^，。；！？\n]{1,14}?)(?:會|有|很|非常|嚴重|重度|輕微|的)*$/.exec(part);
        if (to) return split(to[1]);
        const known = part.match(ALLERGEN);
        if (known) return known;
        if (PASSING.test(clause)) return [];
        // 沒聽過的東西：拿掉人名和副詞，留最靠近「過敏」的那一段
        const last = withoutNames(part, people).split("｜").flatMap(text => text.split(FILLER)).map(text => text.trim()).filter(Boolean).at(-1) ?? "";
        return /沒|不|了|看|治|怕|又|最近|小時候|容易|鼻|眼睛|皮膚/.test(last) ? [] : split(last).filter(item => item.length <= 6);
    });
}

/** 這小句寫了哪些要一直記著的事 */
function factsIn(clause: string, sentence: string, people: readonly string[]): Fact[] {
    if (!clause || DENIES.test(clause) && !/不能|不可|不行/.test(clause)) return [];
    const allergy = allergens(clause, people), passing = PASSING.test(clause);
    if (passing && !allergy.length) return [];
    const eats = [...clause.matchAll(SYMPTOM)].filter(m => !NOT_FOOD.test(m[1])).flatMap(m => split(m[1]));
    const cannot = [...clause.matchAll(/(?<!不)不(?:能|可以|可|行)(?!不)(?:再|亂|隨便|多)?[吃喝碰]([^，。；！？\n]{1,14})/g)].filter(m => !NOT_FOOD.test(m[1]) && !PASSING.test(sentence)).flatMap(m => split(m[1]));
    const things: Fact[] = [
        ...Array.from(new Set([...(eats.length ? eats : allergy), ...(eats.length ? allergy.filter(item => !eats.some(food => item.includes(food) || food.includes(item))) : [])]), item => ({ item, said: null, allergy: true })),
        ...cannot.filter(item => !eats.includes(item) && (eats.length > 0 || !allergy.includes(item))).map(item => ({ item, said: null })),
        ...SPECIAL.filter(([, said]) => said.test(clause)).map(([item, said]) => ({ item, said, allergy: true })),
    ];
    const ill = ILLNESS.filter(([, said]) => said.test(clause) && !noIll(clause, said)).map(([item, said]) => ({ item, said }));
    const drug = ill.length || things.length ? null : /(?:長期|每天|天天|固定|一直|定期)[^，。；！？\n]{0,4}(?:吃|服用?|用|打)([^，。；！？\n]{0,8}(?:藥|胰島素|針))/.exec(clause);
    return [...things, ...ill, ...(drug ? [{ item: "長期用藥", said: /(?:長期|每天|天天|固定|一直|定期)[^，。；！？\n]{0,4}(?:吃|服用?|用|打)[^，。；！？\n]{0,8}(?:藥|胰島素|針)/ }] : [])];
}

const clausesOf = (text: string) => text.split(/[，。；！？\n]/).map(part => part.trim()).filter(Boolean);
/** 籠統一句「過敏已經好了」（沒講是哪一種）；「今天沒有過敏」不算 */
const ALL_GONE = /^(?:｜|[她他我你妳]|自己|說|的|現在|已經|都|完全)*(?:(?:沒有|不會|不再|不)(?:再)?過敏了?|過敏(?:已經|都|完全|全部?|現在)*(?:好|痊癒|康復|沒)了?)$/;
/** 這段講到這件事時怎麼說：有（true）、說沒有了（false）、沒講到（null）；同一段後面說的算 */
function saysFact(text: string, { item, said, allergy }: Fact, people: readonly string[]): boolean | null {
    let found: boolean | null = null;
    for (const sentence of text.split(/[。！？\n]/)) { let here = false; for (const clause of clausesOf(sentence)) {
        // 沒講是哪一種：寫明的那幾種照留；同一句前面才剛講到這一種，說的就是它
        if (allergy && ALL_GONE.test(withoutNames(clause, people))) { if (here || item === "過敏體質") found = false; continue; }
        if (!(said ? said.test(clause) : clause.includes(item))) continue;
        here = true;
        if ((said && noIll(clause, said)) || DENIES.test(clause) && !/不能|不可|不行/.test(clause)) found = false;
        else if (said || ABOUT_SAFE.test(clause)) found = true;
    } }
    return found;
}

/** 講明了 old 裡的那一種過敏已經沒有了 */
export const mentionsCured = (next: string, old: string, people: readonly string[]): boolean =>
    clausesOf(old).flatMap(clause => factsIn(clause, old, people)).some(fact => fact.allergy && saysFact(next, fact, people) === false);

/** next 只籠統說過敏好了，old 寫明了是哪一種：不能拿 next 換掉 old */
export function vagueCure(next: string, old: string, people: readonly string[]): boolean {
    if (!clausesOf(next).some(clause => ALL_GONE.test(withoutNames(clause, people)))) return false;
    return clausesOf(old).flatMap(clause => factsIn(clause, old, people)).some(fact => fact.allergy && fact.item !== "過敏體質" && saysFact(next, fact, people) === null);
}

/**
 * written：模型這次寫的；before：上一版（收回、更正過的先拿掉了）；memories：還留著的長期記憶，舊到新。
 * people：句子裡省略主詞時，往前找是在說誰。
 */
export function keepSafety(written: string, before: string, memories: readonly string[], people: readonly string[]): string {
    const back: string[] = [];
    const has = (text: string, fact: Fact) => saysFact(text, fact, people) === true;
    for (const sentence of before.split(/(?<=[。！？!?\n])/)) {
        const whole = sentence.replace(/^[\s\-・•*]+|[。！？!?\s]+$/g, "");
        let who = "", first = true;
        for (const part of sentence.split(/(?<=[，；])/)) {
            const clause = part.replace(/^[\s\-・•*]+|[，；。！？!?\s]+$/g, "");
            const named = people.filter(name => name && clause.includes(name)).sort((a, b) => clause.indexOf(a) - clause.indexOf(b))[0] ?? "";
            const missing = factsIn(clause, sentence, people).some(fact => {
                if (has(written, fact) || back.some(line => has(line, fact))) return false;
                // 最後一次講到的算數
                for (let i = memories.length - 1; i >= 0; i -= 1) { const said = saysFact(memories[i], fact, people); if (said !== null) return said; }
                return false;
            });
            // 半句沒寫是誰、前面也認不出來：補整句，不補一句不知道在說誰的
            if (missing) back.push(`${named || first ? clause : who ? `${who}${clause}` : whole}。`);
            who = named || who; first = false;
        }
    }
    return back.length ? `${written.trimEnd()}\n${back.join("\n")}` : written;
}

/** 這句記到了哪些東西的名稱（測試看的） */
export const safetyItems = (clause: string, people: readonly string[]): string[] => factsIn(clause, clause, people).map(fact => fact.item);
