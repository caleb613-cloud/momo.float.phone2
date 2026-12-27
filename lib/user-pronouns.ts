/** 依使用者人設的性別決定代稱：女性 她／妳，男性 他／你；沒寫或保密就只用名字、對白用「你」。 */
export function userPronouns(gender?: string | null): { third: string; second: string } {
  const g = (gender || "").trim().toLowerCase();
  if (g.startsWith("女") || /^(female|f|woman|girl)$/.test(g)) return { third: "她", second: "妳" };
  if (g.startsWith("男") || /^(male|m|man|boy)$/.test(g)) return { third: "他", second: "你" };
  return { third: "", second: "你" };
}
