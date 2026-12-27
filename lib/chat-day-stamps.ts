// 聊天室的日期膠囊：每個日曆日只在當天第一則看得到的訊息上面放一顆。

/** 哪幾列上面要放日期。visible 是由上往下、畫面上真的有東西的列；時間亂掉往回跳的不重複放。 */
export function dayStampRows(visible: ReadonlyArray<{ index: number; createdAt: string }>): Map<number, string> {
    const rows = new Map<number, string>();
    let last = -Infinity;
    for (const { index, createdAt } of visible) {
        const date = new Date(createdAt);
        const day = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
        if (!(day > last)) continue;
        last = day;
        rows.set(index, createdAt);
    }
    return rows;
}
