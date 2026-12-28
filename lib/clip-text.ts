/** 截到 max 個字；剛好切在表情中間時整顆不要，不留半個字元 */
export function clipText(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "").replace(/\u200D$/, "");
}
