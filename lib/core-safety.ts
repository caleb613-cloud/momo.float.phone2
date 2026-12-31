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
const ABOUT_SAFE = /過敏|(?<!不)不能(?!不)|不可以?|不行|不吃|不喝|不碰|避開|忌|禁|疹|休克|發作|不適|會癢/;
const DENIES = /(?:沒有?|不是|不會|不再|並非|其實不)(?:在)?(?:對|會)?[^，。；！？\n]{0,10}過敏|(?:可以|能|敢)(?:再)?[吃喝碰]|(?:已經|都)?(?:好了|痊癒|康復)|停藥|不用(?:再)?吃藥/;
/** 「沒有氣喘」；「氣喘最近沒有發作」不是說沒有 */
const noIll = (clause: string, said: RegExp) => new RegExp(`(?:沒有?|不是)(?:得過?|罹患|什麼)?(?:${said.source})`, said.flags).test(clause);

const clean = (item: string) => item.replace(/^(?:所有的?|任何|各種|含有?|有|帶|到|的)+|(?:類的?(?:東西|食物)?|製品|之類的?|等等?|的?(?:東西|食物))$/g, "").trim();
const split = (text: string) => text.split(/[、和跟與及或]|還有|以及/).map(clean).filter(item => item.length >= 1 && item.length <= 10);

type Fact = { item: string; said: RegExp | null };
/** 這小句寫了哪些要一直記著的事 */
function factsIn(clause: string, sentence: string): Fact[] {
    if (!clause || (PASSING.test(clause) && !/對[^，。；！？\n]{1,14}過敏/.test(clause)) || DENIES.test(clause) && !/不能|不可|不行/.test(clause)) return [];
    const things = [
        ...[...clause.matchAll(/對([^，。；！？\n]{1,14}?)(?:會|有|很|非常|嚴重|重度|輕微|的)*過敏/g)].flatMap(m => split(m[1])),
        ...[...clause.matchAll(/(?:吃|喝|碰)到?([^，。；！？\n]{1,8}?)(?:就|都)?會(?:嚴重)?過敏/g)].flatMap(m => split(m[1])),
        ...[...clause.matchAll(/(?<!不)不(?:能|可以|可|行)(?!不)(?:再|亂|隨便|多)?[吃喝碰]([^，。；！？\n]{1,14})/g)].filter(m => !NOT_FOOD.test(m[1]) && !PASSING.test(sentence)).flatMap(m => split(m[1])),
    ].map(item => ({ item, said: null }));
    const ill = ILLNESS.filter(([, said]) => said.test(clause) && !noIll(clause, said)).map(([item, said]) => ({ item, said }));
    const drug = ill.length || things.length ? null : /(?:長期|每天|天天|固定|一直|定期)[^，。；！？\n]{0,4}(?:吃|服用?|用|打)([^，。；！？\n]{0,8}(?:藥|胰島素|針))/.exec(clause);
    return [...things, ...ill, ...(drug ? [{ item: "長期用藥", said: /(?:長期|每天|天天|固定|一直|定期)[^，。；！？\n]{0,4}(?:吃|服用?|用|打)[^，。；！？\n]{0,8}(?:藥|胰島素|針)/ }] : [])];
}

const clausesOf = (text: string) => text.split(/[，。；！？\n]/).map(part => part.trim()).filter(Boolean);
/** 這段講到這件事時怎麼說：有（true）、說沒有了（false）、沒講到（null）；同一段後面說的算 */
function saysFact(text: string, { item, said }: Fact): boolean | null {
    let found: boolean | null = null;
    for (const clause of clausesOf(text)) {
        if (!(said ? said.test(clause) : clause.includes(item))) continue;
        if ((said && noIll(clause, said)) || DENIES.test(clause) && !/不能|不可|不行/.test(clause)) found = false;
        else if (said || ABOUT_SAFE.test(clause)) found = true;
    }
    return found;
}

/**
 * written：模型這次寫的；before：上一版（收回、更正過的先拿掉了）；memories：還留著的長期記憶，舊到新。
 * people：句子裡省略主詞時，往前找是在說誰。
 */
export function keepSafety(written: string, before: string, memories: readonly string[], people: readonly string[]): string {
    const back: string[] = [];
    const has = (text: string, fact: Fact) => saysFact(text, fact) === true;
    for (const sentence of before.split(/(?<=[。！？!?\n])/)) {
        const whole = sentence.replace(/^[\s\-・•*]+|[。！？!?\s]+$/g, "");
        let who = "", first = true;
        for (const part of sentence.split(/(?<=[，；])/)) {
            const clause = part.replace(/^[\s\-・•*]+|[，；。！？!?\s]+$/g, "");
            const named = people.filter(name => name && clause.includes(name)).sort((a, b) => clause.indexOf(a) - clause.indexOf(b))[0] ?? "";
            const missing = factsIn(clause, sentence).some(fact => {
                if (has(written, fact) || back.some(line => has(line, fact))) return false;
                // 最後一次講到的算數
                for (let i = memories.length - 1; i >= 0; i -= 1) { const said = saysFact(memories[i], fact); if (said !== null) return said; }
                return false;
            });
            // 半句沒寫是誰、前面也認不出來：補整句，不補一句不知道在說誰的
            if (missing) back.push(`${named || first ? clause : who ? `${who}${clause}` : whole}。`);
            who = named || who; first = false;
        }
    }
    return back.length ? `${written.trimEnd()}\n${back.join("\n")}` : written;
}
