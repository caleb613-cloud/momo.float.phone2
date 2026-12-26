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
      .map((c) => decodeXmlEntities(c.trim().replace(/^["“「]|["”」]$/g, "")))
      .filter(Boolean);
    if (choices.length > 0) {
      options = { choices };
    }
  }

  return { frames, options, rawText: trimmed };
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
      return `<content><scene>${escapeXmlText(speaker)}|"${escapeXmlText(input)}"</scene></content>`;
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
