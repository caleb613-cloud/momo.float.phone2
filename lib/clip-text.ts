/** 截到 max 個字；剛好切在表情中間時整顆不要，不留半個字元 */
export function clipText(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "").replace(/\u200D$/, "");
}

/** 留最後 max 個字；剛好切在表情中間時整顆不要 */
export function clipTail(text: string, max: number): string {
  return text.length <= max ? text : text.slice(-max).replace(/^[\uDC00-\uDFFF]/, "").replace(/^[\u200D\uFE0F]+/, "");
}
