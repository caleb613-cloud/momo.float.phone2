// lib/memory-today.ts — 整理記憶的提示詞裡寫今天是幾號，模型才判斷得出哪些事過了。
/** 2027-01-01 → 「2027-01-01（週五）」 */
export const todayText = (day: string): string => {
    const at = new Date(`${day}T00:00:00Z`);
    return Number.isNaN(at.getTime()) ? day : `${day}（週${"日一二三四五六"[at.getUTCDay()]}）`;
};
