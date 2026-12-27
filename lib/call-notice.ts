// 通話小字：存的那句（[我結束通話了語音通話]）換成畫面上看得順的話。只管顯示，存的內容不動。
const KIND = "群?(?:語音|視訊|影片)通話";

export function callNoticeText(content: string, who: { character: string; user?: string; sender?: string; fromCharacter?: boolean }): string {
    const { character, user, sender, fromCharacter } = who;
    return content
        .replace(new RegExp(`\\[我向(.+?)發起了(${KIND})\\]`), (_, target: string, kind: string) => {
            // 私聊：對象是使用者＝角色打來的；群聊只能看是誰的訊息
            if (user && target === user) return `${character}向你發起了${kind}`;
            // 「向群聊發起了群語音通話」：前面說了群聊，後面不用再一個群
            const plain = target === "群聊" ? kind.replace(/^群/, "") : kind;
            if (target === "群聊" && fromCharacter) return `${sender || character}向群聊發起了${plain}`;
            return `你向${target}發起了${plain}`;
        })
        .replace(new RegExp(`\\[我發起了(${KIND})\\]`), (_, kind: string) => `${character}發起了${kind}`)
        .replace(new RegExp(`\\[我結束通話了(${KIND})\\](?:\\(時長\\s*(.+?)\\))?`), (_, kind: string, long?: string) => `你結束了${kind}${long ? `，時長 ${long}` : ""}`)
        .replace(new RegExp(`\\[我拒絕了(${KIND})\\]`), (_, kind: string) => `你拒絕了${kind}`)
        .replace(new RegExp(`\\[我取消了(${KIND})\\]`), (_, kind: string) => `你取消了${kind}`);
}

/** 上一則畫面上看得到的東西是不是別的（通話膠囊、日期）：是的話後面那則就重新算第一則，頭像要出現 */
export function startsAfterBreak(index: number, previous: number, inCall: (index: number) => boolean, showsDay: boolean): boolean {
    if (showsDay) return true;
    for (let i = index - 1; i > previous; i -= 1) if (inCall(i)) return true;
    return false;
}
