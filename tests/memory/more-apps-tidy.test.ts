// 漫卷、日記、在場、朋友圈、查手機、通話：同一件事只講一次，禁止一條都不能少，改過的一個字都不動。純字串，不打 API。
// 對照表 fixtures/more-apps-tidy-map.json 跟 docs/qa/prompt-tidy/more-apps.md 是同一份。
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { CALL_TALK_RULES } from "../../lib/writing-habits";
import { tidyAppMessages, tidyCallMessages, tidyHostSystem } from "../../lib/prompt-once-more";
import { previewVnPromptPayload } from "../../lib/vn-engine";
import { previewDiaryEntryPromptPayload } from "../../lib/diary-entry-engine";
import { previewInterviewMagazinePromptPayload } from "../../lib/interview-magazine-engine";
import { saveUserIdentities, loadBindingConfig, saveBindingConfig } from "../../lib/settings-storage";

type Any = any;
type Row = { when: string; old: string[]; now: string[] };
const rows = JSON.parse(readFileSync(new URL("./fixtures/more-apps-tidy-map.json", import.meta.url), "utf8")) as Row[];
const names = { char: "周遠", user: "小晴" };
const fill = (text: string) => text.split("{{char}}").join(names.char).split("{{user}}").join(names.user);
const factory = createBuiltinPreset().prompts.map(p => p.content ?? "").filter(text => /<(moments_|vn_output|diary_entry|checkphone_|optional_actions|voice_call|video_call)/.test(text));
const NONE = { vnScenes: "目前沒有場景，bg 一律不要寫（下面要求寫明 bg 的規則這次不適用）", vnSprites: "目前沒有立繪，sprite 一律不要寫（下面要求寫明 sprite 的規則這次不適用）" };
/** 外文規則是程式每次放進去的 */
const bilingual = (start: string) => rows.find(row => row.old[0].startsWith(start))!.old.join("\n");
const VN_LINES = bilingual("- **只有對白需要雙語**"), MOMENTS_LINES = bilingual("- **非中文語言譯文");
const page = (text: string, empty = false) => fill(text).replace("{{chatBilingualInstruction}}", () => text.includes("<vn_output") ? VN_LINES : text.includes("<moments_") ? MOMENTS_LINES : "").replace("{{vnScenes}}", empty ? NONE.vnScenes : "碼頭").replace("{{vnSprites}}", empty ? NONE.vnSprites : "周遠/微笑");
const tidy = (text: string, extra = "") => { const list: Any[] = [{ role: "system", content: text }, ...(extra ? [{ role: "system", content: extra }] : [])]; tidyAppMessages(list, names); return String(list[0].content); };
const optional = factory.find(text => text.includes("<optional_actions>"))!;
const lines = (text: string) => text.split("\n").map(line => line.trim()).filter(Boolean);

test("拿掉或改寫的每一行都在對照表裡，改後的字都還在", () => {
  const known = new Set(rows.flatMap(row => row.old.map(fill))), used = new Set<string>();
  for (const text of factory) for (const empty of [false, true]) {
    const before = page(text, empty), after = tidy(before, "<moments_post_instruction>"), left = new Set(lines(after));
    for (const line of lines(before)) if (!left.has(line)) { assert.ok(known.has(line), `沒登記就不見了：${line}`); used.add(line); }
    for (const row of rows) if (row.old.some(line => lines(before).includes(fill(line)) && !left.has(fill(line)))) for (const key of row.now) assert.ok(after.includes(fill(key)), `${row.when}：${key}`);
  }
  for (const row of rows.filter(row => !/在場|通話/.test(row.when))) for (const line of row.old) assert.ok(used.has(fill(line)), `這一行沒有動到：${line}`);
});
test("再整理一次不會再變；她改過的那一行照送", () => {
  for (const text of factory) { const once = tidy(page(text)); assert.equal(tidy(once), once); }
  for (const row of rows) for (const line of row.old) { const mine = `${fill(line)}（我加的）`; assert.equal(tidy(`<moments_post_instruction>\n${mine}`), `<moments_post_instruction>\n${mine}`); }
});
test("可選動作只在朋友圈整理", () => assert.equal(tidy(page(optional)), page(optional)));
test("真的送出去的整包", async () => {
  saveUserIdentities([{ id: "me", name: "小晴" } as Any]); const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "me" } });
  const { id } = newChar({ name: "周遠", persona: "修船的人。" }), whole = (seen: Any) => seen.messages.map((m: Any) => m.content).join("\n");
  const vn = whole(await previewVnPromptPayload(id, []));
  assert.match(vn, /- \*\*只有對白需要雙語\*\*：旁白、動作/);
  assert.match(vn, /【可用場景】目前沒有場景，bg 一律不要寫\n/); assert.doesNotMatch(vn, /必須寫明 bg|必須寫明 sprite|切換 sprite/);
  assert.equal(whole(await previewDiaryEntryPromptPayload(id, [])).split("Markdown").length - 1, 1);
  for (const mode of ["opening", "host", "article"]) { const text = whole(await previewInterviewMagazinePromptPayload({ theme: "燈塔", characterIds: [id], mode, transcript: [] } as Any)); assert.equal(text.split("你不扮演嘉賓").length - 1, 1, mode); if (mode === "article") assert.equal(text.split("不要寫具體姓名").length - 1, 1); }
});
test("在場：主持人的提示詞換成自己的，不扮演、不代答照送", () => {
  const line = "你不扮演嘉賓，也不替使用者回答。你只負責做足功課、提出有現場感和人物縱深的問題。", ask = "問題要推動對談，不要總結，不要代答。";
  assert.deepEqual(tidyHostSystem("我自己寫的主持人", [line, ask]), [line, ask]);
  assert.deepEqual(tidyHostSystem("你不扮演嘉賓，也不替使用者回答；你只負責開場", [line, ask]), ["你要做足功課、提出有現場感和人物縱深的問題。", "問題要推動對談，不要總結。"]);
});
test("通話：日期和字數照誰的，留離輸出近的那次；後面沒送就不動", () => {
  const call = page(factory.find(text => text.includes("<voice_call_format>"))!).replace(/\{\{[^}]+\}\}/g, "2026年12月30日，星期三"), run = (...rest: string[]) => { const list: Any[] = [call, CALL_TALK_RULES, ...rest].map(content => ({ role: "system", content })); tidyCallMessages(list, names); return list.map(m => m.content).join("\n"); };
  assert.equal(run(), [call, CALL_TALK_RULES].join("\n"));
  const text = run("### 此刻\n- 現在：中午 12:34\n- 今天是 12 月 30 日（週三），明天是 12 月 31 日（週四）。", "- 像平常講電話，口語；一次說幾句照上面的通話格式。字數、則數、文風有設定就照設定，沒設定就照世界書寫明的。");
  assert.doesNotMatch(text, /\n今天：/); assert.equal(text.split("一次說幾句照上面的通話格式").length - 1, 1); assert.match(text, /下面每一條一律禁止/);
});
