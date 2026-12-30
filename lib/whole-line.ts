/** 只換一整行（或連續幾整行）都跟 legacy 一樣的；同一行前後自己加過字的，就是改過了，原樣留著。next 是 null 時整行拿掉 */
export function swapWholeLines(content: string, legacy: string, next: string | null): string {
    if (!content.includes(legacy)) return content;
    let out = "";
    let from = 0;
    for (let at = content.indexOf(legacy); at >= 0; at = content.indexOf(legacy, at + legacy.length)) {
        const end = at + legacy.length;
        if ((at > 0 && content[at - 1] !== "\n") || !/^[ \t]*(?:\r?\n|$)/.test(content.slice(end, end + 200))) continue;
        // 整行拿掉：連同前面的換行一起拿，不留空行
        out += next === null ? content.slice(from, Math.max(from, at - 1)) : content.slice(from, at) + next;
        from = end;
    }
    return out + content.slice(from);
}
