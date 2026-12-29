// 桌面和 App 的字型由誰決定：上傳字型 → 她選過的字體模式 → 主題或美化包指定的字型 → 內建混排。
import { DEFAULT_FONT_FAMILY, type ThemeProfile } from "./theme-types";

export const TYPE_MODE_KEY = "--float-type-mode";

type FontSource = Pick<ThemeProfile, "fontFamily" | "globalCustomCSS">;

const ROOT_SELECTOR = /^(?::root|html|body|\[data-ui=["']?phone-screen["']?\])(?:\s*,\s*(?::root|html|body|\[data-ui=["']?phone-screen["']?\]))*$/;
// 註解、字串、結構符號、其他文字。字串整段一次吃完：內嵌字型有十幾 MB，逐字重複會撐爆堆疊
const CSS_TOKEN = /\/\*[\s\S]*?(?:\*\/|$)|"[^"\\\n]*(?:\\[\s\S][^"\\\n]*)*"?|'[^'\\\n]*(?:\\[\s\S][^'\\\n]*)*'?|[{};]|[^"'{};/]+|\//g;
let lastCss = "";
let lastFont = "";

/** 自訂樣式裡指定的字型：根層級的照樣式順序取最後生效的那筆；只寫在局部選擇器的取第一筆 */
function fontInCss(css: string): string {
  if (!css.includes("--app-font-family")) return "";
  // 桌面每次重畫都會問，同一份樣式不重新解析
  if (css === lastCss) return lastFont;
  const stack: string[] = [];
  let text = "";
  let first = "";
  let root = "";
  let important = false;
  const declare = () => {
    const value = /^\s*--app-font-family\s*:\s*([\s\S]+)/.exec(text)?.[1].trim();
    if (!value) return;
    first ||= value;
    if (stack.length > 1 || (stack.length === 1 && !ROOT_SELECTOR.test(stack[0]))) return;
    const strong = /!\s*important$/i.test(value);
    if (important && !strong) return;
    root = value;
    important = strong;
  };
  for (const [token] of css.matchAll(CSS_TOKEN)) {
    if (token.startsWith("/*")) continue;
    if (token === "{") {
      stack.push(text.trim());
      text = "";
    } else if (token === "}" || token === ";") {
      declare();
      text = "";
      if (token === "}") stack.pop();
    } else {
      text += token;
    }
  }
  declare();
  lastCss = css;
  lastFont = root || first;
  return lastFont;
}

/** 主題或美化包指定的字型（不含上傳字型） */
export function specifiedFontFamily(theme: FontSource, cssOverrides: Record<string, string>): string {
  return fontInCss(theme.globalCustomCSS || "") || cssOverrides["--app-font-family"] || theme.fontFamily || DEFAULT_FONT_FAMILY;
}

export type FontDecision = "upload" | "mode" | "specified" | "default";

const TYPE_MODE_VALUES = new Set(["mixed", "sans", "serif"]);

export function fontDecision(uploaded: boolean, theme: FontSource, cssOverrides: Record<string, string>): FontDecision {
  if (uploaded) return "upload";
  if (TYPE_MODE_VALUES.has(cssOverrides[TYPE_MODE_KEY])) return "mode";
  return specifiedFontFamily(theme, cssOverrides) === DEFAULT_FONT_FAMILY ? "default" : "specified";
}
