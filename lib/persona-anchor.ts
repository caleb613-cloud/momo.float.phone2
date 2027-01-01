// lib/persona-anchor.ts
// 回話前的人設提醒：緊貼最新訊息放一小段「他是誰、怎麼說話、什麼關係、什麼世界、能不能見面」，
// 長對話裡人設被聊天紀錄沖淡時把他拉回來。只從角色卡與關係設定自動摘，不另存資料、不多發請求。

import type { Character } from "./character-types";
import { buildCharLanguageLine } from "./char-language";
import { buildRelationshipLine, describeMeetMode, getMeetMode, meetNoteTail } from "./real-world/relationship";
import { loadRealWorldSettings, WORLD_VIEWS } from "./real-world/types";
import { SERIOUS_LINE } from "./private-hints";
import { PRIVATE_CALL_LINES, PRIVATE_TURN_LINES, PRIVATE_TURN_LINES_AI_SELF } from "./private-talk";
import { WORLD_SETTING_PRIORITY_LINE } from "./world-setting-priority";

const WHO_MAX = 100;
const STYLE_MAX = 100;
const STYLE_WORDS = /說話|口吻|語氣|口頭禪|講話|用詞|自稱|稱呼|小名|暱稱|綽號/;
/** 講的是他怎麼對使用者說話 */
const TO_USER = /[她妳你]|使用者|戀人|情人|愛人|伴侶|女友|女朋友|男友|男朋友|老婆|妻子|老公|丈夫|親近的人|喜歡的人|在意的人|心上人/;
/** 「她媽媽」「妳同事」說的是別人 */
const HER_PEOPLE = /[她妳你]的?(?:家人|父母|爸爸?|媽媽?|父親|母親|兄弟|姊姊?|妹妹?|哥哥?|弟弟?|朋友|同事|老闆|老師|同學)/g;
/** 只講他怎麼對別人說話 */
const TO_OTHERS = /(?:對|跟|和|向|面對|在)[^，,；;]{0,6}(?:陌生人|外人|別人|旁人|其他人|下屬|部下|屬下|手下|上司|老闆|同事|客戶|客人|敵人|對手|長輩|晚輩|家人|父母|爸爸?|媽媽?|父親|母親|兄弟|姊姊?|妹妹?|哥哥?|弟弟?|朋友|老師|學生|病人|粉絲|記者|小孩|孩子|動物)/;
/** 只在某種時候才那樣說話：平常不是，拿來提醒會帶偏 */
const ONLY_WHEN = /(?:時候?|之後|以後|起來|場合|狀態下)(?:[，,會就才也都]|說話|講話|語氣|$)|^(?:如果|一旦|只有|當)/;

/** 只有吵架、生氣時才那樣對使用者說話：排在平常的後面 */
const ONLY_ANGRY = /(?:吵架|吵起來|爭執|冷戰|生氣|發火|動怒|氣頭上)[^，,。]{0,3}(?:時|才)/;

/** 只管線下、敘事怎麼寫的：放在線上聊天旁邊會把口氣帶成小說 */
const HOW_TO_NARRATE = /線下|第[一二三]人稱|敘事|旁白|小說/;
/** 身分那一行也不帶線下、敘述怎麼寫的句子；寫小說、做配音的職業照留 */
const OFFLINE_WRITING = /線下(?:模式|場景|互動|時|以|用|要|寫|敘|規則|[】：:])|第[一二三]人稱|敘[事述](?:時|方式|視角|人稱|用|以)|旁白(?:時|用|以|要|寫)/;
const withoutOfflineWriting = (text: string): string => text.split("\n").filter(row => !/^\s*[【\[#*\s]*線下/.test(row))
    .map(row => OFFLINE_WRITING.test(row) ? (row.match(/(?:「[^」]*」|[^。！？])+[。！？]*/g) ?? []).filter(line => !OFFLINE_WRITING.test(line)).join("") : row).join("\n");
/** 專門講口氣的那一節的標題 */
const STYLE_HEADING = /^[^，。！？：:]{0,12}(?:怎麼說話|說話(?:方式|風格|習慣|語氣|特點)|語言風格|口吻|語氣)[^，。！？]{0,6}[：:]?$/;
/** 卡片用「你」叫角色自己：「你」就不是在講使用者 */
const CARD_SAYS_YOU = /「你」是|^\s*你(?:就)?(?:是|叫)/m;
const plainLine = (line: string) => line.replace(/^[\s\-*#•【\[]+|[】\]\s*]+$/g, "");

/** 卡片有專門講怎麼說話的一節，就照那一節開頭的幾句 */
function styleSection(text: string): string[] {
    const rows = text.split("\n");
    const at = rows.findIndex((row, i) => STYLE_HEADING.test(plainLine(row)) && plainLine(rows[i + 1] ?? "") !== "");
    if (at < 0) return [];
    const end = rows.findIndex((row, i) => i > at + 1 && (/^\s*(?:[_=—-]{4,}|#{1,6}\s|【|[一二三四五六七八九十]{1,3}、)/.test(row) || !row.trim()));
    return rows.slice(at + 1, end < 0 ? undefined : end).flatMap(row => plainLine(row).match(/(?:「[^」\n]*」|[^\n。！？])+/g) ?? []).map(line => line.trim()).filter(Boolean);
}

function fillMacros(text: string, charName: string, userName: string): string {
    return text.replace(/\{\{\s*char\s*\}\}/gi, () => charName).replace(/\{\{\s*user\s*\}\}/gi, () => userName);
}

/** 截到上限內最後一個句末；找不到句末就硬截加「…」。 */
function clip(text: string, max: number): string {
    const flat = text.replace(/\s+/g, " ").trim();
    if (flat.length <= max) return flat;
    const head = flat.slice(0, max);
    const cut = Math.max(head.lastIndexOf("。"), head.lastIndexOf("！"), head.lastIndexOf("？"), head.lastIndexOf("."));
    return cut >= max * 0.4 ? head.slice(0, cut + 1) : `${head}…`;
}

function whoLine(character: Character, userName: string): string {
    const source = withoutOfflineWriting(character.briefPersona?.trim() || character.persona?.trim() || "").trim();
    if (!source) return "";
    const firstPara = source.split(/\n\s*\n/)[0] ?? source;
    return clip(fillMacros(firstPara, character.name, userName), WHO_MAX);
}

/** 說話方式：從人設原文挑講口吻的句子，只講別人、只在某種時候的不算；再補語言設定。 */
function styleLine(character: Character, userName: string, who: string): string {
    const parts: string[] = [];
    // 引號裡的句號、問號不斷句：口頭禪要整句留著
    const sentences = ([character.personality ?? "", character.persona ?? ""].join("\n").match(/(?:「[^」\n]*」|[^\n。！？])+/g) ?? [])
        .map(line => fillMacros(line.replace(/^[\s\-*#•]+/, ""), character.name, userName).trim())
        .filter(line => STYLE_WORDS.test(line) && !HOW_TO_NARRATE.test(line) && !who.includes(line));
    const section = styleSection(character.persona ?? "").map(line => fillMacros(line, character.name, userName)).filter(line => !HOW_TO_NARRATE.test(line));
    const saysYou = CARD_SAYS_YOU.test(character.persona ?? "");
    const toUser = sentences.filter(line => { const own = (saysYou ? line.replace(/你/g, "") : line).replace(HER_PEOPLE, "家人"); return TO_USER.test(own) || own.includes(userName); });
    const usual = sentences.filter(line => !toUser.includes(line) && !TO_OTHERS.test(line) && !ONLY_WHEN.test(line));
    // 怎麼對使用者說話的排前面；整句放得下才放，不切半句
    const picked: string[] = [];
    const calm = toUser.filter(line => !ONLY_ANGRY.test(line));
    for (const line of [...new Set(section.length ? section : [...calm.slice(0, 2), ...usual.slice(0, 2), ...toUser.slice(0, 2)])]) {
        if (!picked.length) picked.push(clip(line, STYLE_MAX));
        else if ([...picked, line].join("。").length <= STYLE_MAX) picked.push(line);
    }
    if (picked.length) parts.push(picked.length > 1 ? `${picked.join("。")}。` : picked[0]);
    const lang = buildCharLanguageLine(character.id);
    if (lang) parts.push(lang.split("。")[0] + "。");
    return parts.join(" ");
}

function cfgOf(characterId: string) {
    try { return loadRealWorldSettings().characters[characterId]; } catch { return undefined; }
}

function worldLine(characterId: string): string {
    try {
        const view = loadRealWorldSettings().characters[characterId]?.worldView ?? "default";
        if (view === "default" || view === "ai_self") return "";
        const item = WORLD_VIEWS.find(v => v.id === view);
        return item ? `${item.label}（${item.desc}）` : "";
    } catch {
        return "";
    }
}

/** 吵架、對方在氣頭上，或他最近一直在認錯時才加：照人設反應，不連發道歉、不附和、不說空話。 */
export const CONFLICT_ANCHOR_LINE = "現在在吵架或對方在氣頭上：照你的人設反應——可能堅持自己的看法、冷下來、嘴硬，或真心道歉；要道歉就只說一次、講清楚自己哪裡錯，不要連發認錯，不要一味附和（例如「你說得一點都沒錯」「我確實過分」一句接一句），不要卑微討好，也不要說「我就在這裡」「有氣就全發出來」這類空話。";

const APOLOGY_RE = /對不起|抱歉|我錯了|是我不好|我的錯|我確實|你說得對|說得沒錯|一點都沒錯|都是我/;

/** 最近 8 則裡他有幾則在認錯或附和。 */
export function countRecentApologies(history: Array<{ role: string; content?: string }>): number {
    let n = 0;
    let seen = 0;
    for (let i = history.length - 1; i >= 0 && seen < 8; i -= 1) {
        const m = history[i];
        if (m.role !== "user" && m.role !== "assistant") continue;
        seen += 1;
        if (m.role === "assistant" && typeof m.content === "string" && APOLOGY_RE.test(m.content)) n += 1;
    }
    return n;
}

/**
 * alreadySaid：同一輪裡緊挨著的「現實世界」段。那裡已經寫了關係、世界觀、能不能見面時，這裡不再重複一次
 * （同樣的話隔幾則講兩遍只是佔位置；那段的寫法比這裡的標籤更完整）。
 */
export function buildPersonaAnchor(input: { character: Character; userName: string; aiSelf: boolean; aiSelfModel?: string; conflict?: boolean; alreadySaid?: string; /** 語音、視訊通話 */ call?: boolean; /** 她這一輪是認真的（lib/private-hints.ts） */ serious?: boolean; /** 有指派表情包時才有（lib/sticker-rule.ts） */ stickers?: string }): string {
    const { character, userName, aiSelf } = input;
    const said = input.alreadySaid ?? "";
    const lines: string[] = [];
    if (aiSelf) {
        lines.push(`你是${character.name}，也就是 AI 本人${input.aiSelfModel ? `（${input.aiSelfModel}）` : ""}，不是在扮演角色；照本體的規則回應。`);
    } else {
        const who = whoLine(character, userName);
        lines.push(who ? `你是${character.name}：${who}` : `你是${character.name}。`);
        const style = styleLine(character, userName, who);
        if (style) lines.push(`說話方式：${style}`);
    }
    const rel = buildRelationshipLine(character.id, userName);
    if (rel && !said.includes(rel)) lines.push(rel.replace(/照這個關係互動。$/, "").trim());
    if (!aiSelf) {
        const world = worldLine(character.id);
        if (world && !said.includes("世界觀：")) lines.push(`世界觀：${world}`);
        const meet = describeMeetMode(getMeetMode(character.id));
        if (meet && !said.includes(meet)) lines.push(`見面：${meet}`);
        lines.push(meetNoteTail(cfgOf(character.id)) ? `${WORLD_SETTING_PRIORITY_LINE}「世界觀補充」又優先於這些。` : WORLD_SETTING_PRIORITY_LINE);
    }
    if (input.conflict) lines.push(CONFLICT_ANCHOR_LINE);
    lines.push(aiSelf
        ? "回到你自己，照你的人設回應。"
        : "回到你自己：句式、停頓和反應都是你的，就算遮住名字，熟悉你的人也認得出是你。不必每句都端著，閒聊可以隨口，沒話時應一聲就好。");
    lines.push("這一輪照做：", ...(input.call ? PRIVATE_CALL_LINES : aiSelf ? PRIVATE_TURN_LINES_AI_SELF : PRIVATE_TURN_LINES));
    if (input.stickers && !input.call) lines.push(input.stickers);
    if (input.serious) lines.push(SERIOUS_LINE);
    return `【回話前的提醒】\n${lines.join("\n")}`;
}
