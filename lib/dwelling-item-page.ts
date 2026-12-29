// 棲所：探索收到的頁面能不能看。收完整才算探索過；只差外框的拆掉重包，寫到一半的不收。

const FENCE = "```";

function hasUnclosedTag(html: string, tag: string): boolean {
    const open = html.match(new RegExp(`<${tag}(?=[\\s>])`, "gi"))?.length ?? 0;
    const close = html.match(new RegExp(`</${tag}\\s*>`, "gi"))?.length ?? 0;
    return open > close;
}

function isWholePage(html: string): boolean {
    // 停在標籤、樣式或指令碼中間
    if (/<[a-z/!][^>]*$/i.test(html)) return false;
    if (hasUnclosedTag(html, "style") || hasUnclosedTag(html, "script")) return false;
    const outer = html.replace(/^\s*(?:<!doctype[^>]*>|<!--[\s\S]*?-->|<(?:meta|link)\b[^>]*>|<(style|title)\b[\s\S]*?<\/\1\s*>|\s)+/i, "").match(/^<([a-z][\w-]*)/i)?.[1];
    if (!outer || /^(?:br|hr|img|input|p|li)$/i.test(outer)) return true;
    return new RegExp(`</${outer}\\s*>`, "i").test(html);
}

/** 只有樣式、註解、空的外框：打開是空白的 */
function isBlankPage(html: string): boolean {
    return html.replace(/<!--[\s\S]*?-->|<!doctype[^>]*>|<(style|title)\b[\s\S]*?<\/\1\s*>|<\/?(?:html|head|body|meta|link)\b[^>]*>|&nbsp;/gi, "").trim() === "";
}

/** 停在長度上限時再看嚴一點：外層收了但裡面還有沒關的，就是寫到一半 */
export function hasOpenBlock(page: string): boolean {
    const html = page.replace(/<!--[\s\S]*?-->|<(style|script|svg)\b[\s\S]*?<\/\1\s*>/gi, "");
    if (/<\/html\s*>/i.test(html)) return false;
    return ["div", "section", "article", "main", "header", "footer", "aside", "ul", "ol", "table", "span", "body", "html"].some(tag => hasUnclosedTag(html, tag));
}

/** 可以直接給頁面顯示的內容；寫到一半、看不了的回 null */
export function readableItemPage(raw: string | null | undefined): string | null {
    const text = String(raw ?? "").replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "").trim();
    if (!text) return null;
    const start = text.search(/```[^\n`]*(?:\n|$)/);
    let body = text;
    if (start >= 0) {
        const afterOpen = text.slice(start).replace(/^```[^\n`]*(?:\n|$)/, "");
        const end = afterOpen.lastIndexOf(FENCE);
        body = (end >= 0 ? afterOpen.slice(0, end) : afterOpen).trim();
        // 只寫了結尾的外框：內容在前面
        if (!body) body = text.slice(0, start).trim();
    }
    const at = body.search(/<(?:!doctype|!--|[a-z][\w-]*[\s>])/i);
    // 沒有頁面、只有文字：照文字顯示，外框拿掉
    if (at < 0) return /<\/?[a-z!]|<$/i.test(body) ? null : body || null;
    // 一段話裡夾著粗體、換行這類標記：前面的字也是內容
    const inline = /^<(?:b|strong|i|em|u|s|br|mark)[\s/>]/i.test(body.slice(at));
    const page = (inline ? body : body.slice(at)).trim();
    if (!isWholePage(page) || isBlankPage(page)) return null;
    return `${FENCE}html\n${page}\n${FENCE}`;
}
