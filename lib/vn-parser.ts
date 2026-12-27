import { unwrapModelFence } from "./model-wrap";
import type { VnFrame, VnOptions, VnParsedResponse } from "./vn-types";

export const VN_PARSER_VERSION = 1;

export function decodeXmlEntities(value: string): string {
  return value
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeXmlAttribute(value: string): string {
  return escapeXmlText(value)
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** 模型寫到一半停了：尾巴殘缺的標籤拿掉，沒收尾的 <scene>、<content> 補上，最後那一幕才不會不見。 */
export function closeVnMarkup(raw: string): string {
  let text = raw.replace(/<\/?[a-z][^<>]*$/i, "").trimEnd();
  text = text.replace(/(<scene(?:\s+[^>]*)?>)((?:(?!<\/scene>|<scene[\s>]|<options>|<\/content>)[\s\S])*)(?=<scene[\s>]|<options>|<\/content>|$)/gi, "$1$2</scene>");
  // 選項寫到一半：寫完整的留著，沒寫完的那個不要
  const cutOptions = text.match(/<options>((?:(?!<\/options>|<\/content>)[\s\S])*)$/i);
  if (cutOptions) {
    const whole = [...cutOptions[1].matchAll(/["“「][^"“”「」]+["”」]/g)].map(item => item[0]);
    text = text.slice(0, cutOptions.index) + (whole.length ? `<options>${whole.join("|")}</options>` : "");
  }
  if (/<content>/i.test(text) && !/<\/content>/i.test(text)) text += "\n</content>";
  return text;
}

/** 一行變成一幕：「名字|"台詞"」是對白（直線、引號可以是全形，漏了收尾也認），台詞後面多寫的字另成一幕旁白 */
function lineFrames(line: string): Pick<VnFrame, "speaker" | "text">[] {
  const talk = line.match(/^([^|｜]+)[|｜]\s*(?:"(.*)"|“(.*)”|「(.*)」|["“「](.*))([^"”」]*)$/);
  if (!talk) return [{ text: line }];
  const text = (talk[2] ?? talk[3] ?? talk[4] ?? talk[5] ?? "").trim();
  const after = talk[6].trim();
  const frames: Pick<VnFrame, "speaker" | "text">[] = text ? [{ speaker: talk[1].trim(), text }] : [];
  if (after) frames.push({ text: after });
  return frames;
}

/**
 * Parse AI output in `<scene>` XML format into VnFrames.
 */
export function parseVnResponse(rawText: string): VnParsedResponse {
  // Strip <think>/<thinking> blocks (model reasoning leakage)
  const trimmed = rawText.trim().replace(/<(?:think|thinking)>[\s\S]*?<\/(?:think|thinking)>/gi, "").trim();

  // Extract <content>...</content> or use full text
  const contentMatch = trimmed.match(/<content>([\s\S]*?)<\/content>/i);
  const body = contentMatch ? contentMatch[1].trim() : unwrapModelFence(trimmed);


  // Parse all <scene> tags
  const sceneRegex = /<scene(?:\s+([^>]*))?>([\s\S]*?)<\/scene>/gi;
  const frames: VnFrame[] = [];
  let lastBg: string | undefined;
  let lastSprite: string | undefined;
  let match: RegExpExecArray | null;

  while ((match = sceneRegex.exec(body)) !== null) {
    const attrs = match[1] || "";
    const content = decodeXmlEntities(match[2].trim());

    // Parse bg and sprite attributes
    const bgMatch = attrs.match(/bg\s*=\s*["'“]([^"'”]*)["'”]/i);
    const spriteMatch = attrs.match(/sprite\s*=\s*["'“]([^"'”]*)["'”]/i);

    if (bgMatch) lastBg = decodeXmlEntities(bgMatch[1]);
    if (spriteMatch) lastSprite = decodeXmlEntities(spriteMatch[1]);

    if (!content) {
      // Empty scene with bg/sprite change = scene transition frame
      if (bgMatch || spriteMatch) {
        frames.push({ bg: lastBg, sprite: lastSprite, text: "" });
      }
      continue;
    }

    // Parse lines: "角色名|\"臺詞\"" = dialogue, other = narration
    const lines = content.split("\n").map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      for (const frame of lineFrames(line)) frames.push({ bg: lastBg, sprite: lastSprite, ...frame });
    }
  }

  // If no scenes found, parse lines individually (fallback)
  if (frames.length === 0 && body) {
    const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      for (const frame of lineFrames(line)) frames.push({ ...frame, text: decodeXmlEntities(frame.text) });
    }
  }

  // Parse <options>
  let options: VnOptions | null = null;
  const optionsMatch = body.match(/<options>([\s\S]*?)<\/options>/i);
  if (optionsMatch) {
    const optContent = optionsMatch[1].trim();
    // Split by | and clean quotes
    const choices = optContent
      .split(/[|｜\n]/)
      .map((c) => decodeXmlEntities(c.trim().replace(/^["“]|["”]$/g, "")).trim())
      .filter(Boolean);
    // 整組都只用「」包住＝拿「」當外框（舊的寫法），拆掉；有的有、有的沒有，「」就是說出口的話
    if (choices.length > 1 && choices.every((c) => /^「[^「」]*」$/.test(c)) && !/["“]/.test(optContent)) choices.forEach((c, i) => { choices[i] = c.slice(1, -1); });
    if (choices.length > 0) {
      options = { choices };
    }
  }

  return { frames, options, rawText: trimmed };
}

const ACTION_START = /^(?:我|（我）)?(?:什麼也沒說|沒有說話|沒說話|不說話|不出聲|不回答|沉默|安靜|默默|靜靜|輕輕|慢慢|悄悄|直接|只是|先|又)?[，,]?(?:地)?(?:點點?頭|點了點頭|搖搖?頭|搖了搖頭|低下?頭|抬起?頭|轉身|轉頭|回頭|別開|移開|伸手|伸出|舉起|放下|放開|鬆開|握住|握緊|牽起|牽住|拉住|拉起|拉開|推開|抱住|抱緊|靠近|靠過去|靠在|湊近|退後|退開|後退|走向|走過去|走近|走到|走開|離開|跟上|跟著|追上|坐下|坐到|站起|起身|停下|閉上|睜開|看著|看向|望著|望向|盯著|瞪|笑了|笑著|微笑|苦笑|嘆氣|嘆了|聳肩|聳聳肩|皺眉|揮手|揮揮手|指著|指向|比了|比出|遞給|遞出|接過|拿起|拿出|收起|打開|關上|敲|拍拍|拍了|摸摸|摸了|親了|吻|裝作|假裝|繼續走|繼續看|沉默|不說話|不出聲|什麼也沒說|轉過)/;
const SPOKEN_HINT = /[？?！!~～]|[吧嗎呢啊喔哦啦耶嘛呀][。…]*$|你|妳|謝謝|對不起/;
const SILENT = /不出聲|不說話|沒說話|沒有說話|什麼也沒說|沉默/;

/** 選項拆成說的和做的：「」裡是說出口的話；沒有「」時，開頭是動作就當動作，其餘照舊當一句話 */
export function splitChoice(choice: string): { type: "dialogue" | "narration"; text: string }[] {
  const text = choice.trim();
  const parts: { type: "dialogue" | "narration"; text: string }[] = [];
  const addAction = (raw: string) => {
    const action = raw.replace(/^[\s，,。：:；;]+|[\s，,：:；;]+$/g, "").replace(/^[（(]|[）)]$/g, "").trim();
    if (action) parts.push({ type: "narration", text: action });
  };
  const speechRe = /「([^「」]+)」|“([^“”]+)”|"([^"]+)"/g;
  let last = 0;
  for (const match of text.matchAll(speechRe)) {
    const said = (match[1] ?? match[2] ?? match[3]).trim();
    const at = match.index ?? 0;
    const before = text.slice(last, at);
    const after = text.slice(at + match[0].length);
    // 「看向「入口」的牌子」這種是名稱，不是說話
    const spoken = /[。！？!?…~～，]$/.test(said) || !before.trim() || /[：:，,。]\s*$|[說道問喊答]$/.test(before);
    if (!spoken && after.trim() && !/^[。，,！!？?]/.test(after.trim())) continue;
    addAction(before);
    parts.push({ type: "dialogue", text: said });
    last = at + match[0].length;
  }
  if (last > 0) {
    addAction(text.slice(last));
    return parts;
  }
  const stage = text.match(/^[（(]([^（）()]+)[）)]\s*([\s\S]*)$/);
  if (stage) return [{ type: "narration", text: stage[1].trim() }, ...(stage[2].trim() ? splitChoice(stage[2]) : [])];
  return [{ type: SILENT.test(text) || (ACTION_START.test(text) && !SPOKEN_HINT.test(text)) ? "narration" : "dialogue", text }];
}

/**
 * Package user input into the same XML format as AI output.
 */
export function packageUserInput(
  input: string,
  type: "dialogue" | "narration" | "scene_switch" | "choice",
  meta?: { speaker?: string; bg?: string }
): string {
  const speaker = meta?.speaker || "我";

  switch (type) {
    case "dialogue":
      return `<content><scene>${escapeXmlText(speaker)}|"${escapeXmlText(input)}"</scene></content>`;
    case "narration":
      return `<content><scene>${escapeXmlText(input)}</scene></content>`;
    case "scene_switch":
      return `<content><scene bg="${escapeXmlAttribute(meta?.bg || input)}"></scene></content>`;
    case "choice":
      // 動作走旁白、說話走對話，兩者都有就分兩格；跟手動輸入存成同一種樣子
      return `<content>${splitChoice(input).map((part) => part.type === "narration" ? `<scene>${escapeXmlText(part.text)}</scene>` : `<scene>${escapeXmlText(speaker)}|"${escapeXmlText(part.text)}"</scene>`).join("\n")}</content>`;
    default:
      return `<content><scene>${escapeXmlText(speaker)}|"${escapeXmlText(input)}"</scene></content>`;
  }
}

/**
 * Package multiple user actions into a single message.
 */
export function packageMultiActions(
  actions: { type: "dialogue" | "narration" | "scene_switch"; text: string }[],
  speaker?: string
): string {
  const s = speaker || "我";
  const scenes = actions.map((a) => {
    switch (a.type) {
      case "dialogue": return `<scene>${escapeXmlText(s)}|"${escapeXmlText(a.text)}"</scene>`;
      case "narration": return `<scene>${escapeXmlText(a.text)}</scene>`;
      case "scene_switch": return `<scene bg="${escapeXmlAttribute(a.text)}"></scene>`;
    }
  });
  return `<content>\n${scenes.join("\n")}\n</content>`;
}
