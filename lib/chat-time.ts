const WEEKDAY_NAMES = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

function padTwo(n: number): string {
    return n < 10 ? `0${n}` : `${n}`;
}

/** 讀日期；沒寫年份的（「12-20 21:30」）算今年，落在未來就算去年。瀏覽器自己會讀成 2001 年。 */
export function parseLooseDate(value: string, now = new Date()): Date {
    const short = /^\s*(\d{1,2})[-/.月](\d{1,2})日?(?:[\sT]+(\d{1,2})[:：](\d{2}))?\s*$/.exec(String(value));
    if (!short) return new Date(value);
    const at = (year: number) => new Date(year, Number(short[1]) - 1, Number(short[2]), Number(short[3] ?? 0), Number(short[4] ?? 0));
    // 2 月 29 日往回找最近有這一天的那年；哪一年都沒有的日期（2/30）就是無效
    for (let year = now.getFullYear(); year > now.getFullYear() - 9; year -= 1) {
        const date = at(year);
        if (date.getDate() === Number(short[2]) && date.getMonth() === Number(short[1]) - 1 && date.getTime() <= now.getTime() + 86400000) return date;
    }
    return new Date(Number.NaN);
}

export function formatChatUiTime(dateStr: string): string {
    const date = parseLooseDate(dateStr);
    if (Number.isNaN(date.getTime())) return "";

    const now = new Date();
    const hhmm = `${padTwo(date.getHours())}:${padTwo(date.getMinutes())}`;

    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    // 照日曆往回數：換夏令時間那天不是 24 小時
    const dayBefore = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
    const yesterdayStart = dayBefore(1);

    if (date.getTime() >= todayStart.getTime()) {
        return hhmm;
    }
    if (date.getTime() >= yesterdayStart.getTime()) {
        return `昨天 ${hhmm}`;
    }

    const sevenDaysAgo = dayBefore(6);
    if (date.getTime() >= sevenDaysAgo.getTime()) {
        return `${WEEKDAY_NAMES[date.getDay()]} ${hhmm}`;
    }

    if (date.getFullYear() === now.getFullYear()) {
        return `${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`;
    }

    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`;
}

/** 泡泡旁邊的時間：12 小時制，例如「晚上11:29」 */
export function formatBubbleTime(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const hour = date.getHours();
    const label = hour < 6 ? "凌晨" : hour < 12 ? "上午" : hour < 18 ? "下午" : "晚上";
    return `${label}${hour % 12 || 12}:${padTwo(date.getMinutes())}`;
}

/** 聊天室中間的日期膠囊，只寫日期：今天、昨天、12/12（週六）、2025年6月18日週三 */
export function formatDayStamp(iso: string, now = new Date()): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const daysAgo = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
        - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) / 86400000);
    if (daysAgo === 0) return "今天";
    if (daysAgo === 1) return "昨天";
    const week = `週${"日一二三四五六"[date.getDay()]}`;
    return date.getFullYear() === now.getFullYear()
        ? `${date.getMonth() + 1}/${date.getDate()}（${week}）`
        : `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日${week}`;
}
