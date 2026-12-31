// 日記、訪談（嘉賓回答、專欄成稿）、共創正文：內建文風裡講同一件事的收成一條；一句都沒少、她改過的行不動、關掉時照舊、沒加新的。
// 對照表 docs/slim-talk/diary-interview-cocreate.md，清單共用 lib/prompt-fold.ts。真的組出整包來看，不打真的 API。
import { newChar } from "./helpers/memory-kit";
import { bits, REWORDED } from "./helpers/prose-bits";
import test, { afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { loadChatAppSettings, saveChatAppSettings } from "../../lib/chat-storage";
import { houseProse, PROSE_DEFAULTS, saveProse, type HouseProseKind, titledProse } from "../../lib/house-prose";
import { previewInterviewMagazinePromptPayload } from "../../lib/interview-magazine-engine";
import { assemblePromptPayload } from "../../lib/llm-prompt-assembler";
import { FOLD_TO_TURN, shippedLine } from "../../lib/prompt-fold";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";

type Any = any;
const times = (text: string, part: string) => text.split(part).length - 1;
const bans = (text: string) => (text.match(/禁止|不要|不得/g) ?? []).length;
let id = "";
before(() => {
  ({ id } = newChar({ name: "周遠", persona: "修船的人。話少。" }));
  saveUserIdentities([{ id: "me", name: "小滿", gender: "女" } as Any]);
  saveBindingConfig({ ...loadBindingConfig(), globalDefaults: { apiConfigId: "api1", userIdentityId: "me" } });
});
afterEach(() => { const { houseProse: _off, houseProseText: _text, ...rest } = loadChatAppSettings() as Any; saveChatAppSettings(rest); });
const all = (messages: ReadonlyArray<{ content: unknown }>) => messages.map(m => String(m.content)).join("\n\n");
const app = (...tags: string[]) => all(assemblePromptPayload({ history: [], preset: createBuiltinPreset(), regexes: [], userName: "小滿", timeAware: false, appId: tags[0], appTags: tags, worldBooks: [], character: { id: "c1", name: "周遠", persona: "修船的人。" } } as Any) as Any);
const article = async () => all((await previewInterviewMagazinePromptPayload({ theme: "燈塔", characterIds: [id], mode: "article", transcript: [] } as Any)).messages);
const PLACES: Array<[string, HouseProseKind, () => string | Promise<string>, number]> = [
  ["日記", "diary", () => app("diary", "entries"), 45], ["訪談回答", "interview", () => app("interview_magazine", "answer"), 40],
  ["專欄成稿", "interview", article, 60], ["共創", "cocreate", () => app("cocreate", "write"), 40],
];

test("每一句都還在，收成一條、留在內建文風裡；不加原本沒有的", async () => {
  for (const [name, kind, make, most] of PLACES) {
    const text = await make(), was = titledProse(houseProse(kind));
    assert.deepEqual([...new Set(bits(was).filter(bit => !text.includes(bit) && !(REWORDED[bit] && text.includes(REWORDED[bit]))))], [], name);
    for (const { start } of FOLD_TO_TURN) {
      // 段落長短照 2027-01-01 的重排留在【文風】，接在「重要的地方寫細」後面
      if (start === "- 段落長短要有變化") assert.match(text, /\n- 重要的地方寫細[^\n]*\n- 段落長短要有變化，禁止每段一樣長，禁止每段都照總說、分點、總結寫。\n/); else assert.equal(times(text, shippedLine(start)!), 0, `${name} ${start}`);
    }
    assert.equal(times(text, "### 【禁用 AI 腔】\n敘述和對白都一樣，每一條一律禁止"), 1, name); assert.ok(bans(text) <= most, `${name} ${bans(text)}`);
    // 每輪提醒才有的、這個 App 原本沒送的那幾條，都沒有帶進來
    assert.doesNotMatch(text, /對方喊了幾聲|也停用、改回來|同一種身體反應換說法|下筆前核對/, name);
    for (const { start, to } of FOLD_TO_TURN) if (!was.includes(shippedLine(start)!)) assert.equal(times(text, to.split("。")[0]), 0, `${name} 多了 ${start}`);
  }
});

test("她改過的那行、關掉的照舊", async () => {
  const flip = shippedLine("- 禁止先否定再翻轉的句子")!, mine = `${flip}我加的`;
  saveProse("common", PROSE_DEFAULTS.common.replace(flip, mine));
  for (const [name, , make] of PLACES) assert.equal(times(await make(), mine), 1, name);
  saveProse("common", null);
  saveChatAppSettings({ ...loadChatAppSettings(), houseProse: false });
  for (const [name, , make] of PLACES) assert.doesNotMatch(await make(), /【內建文風】|【禁用 AI 腔】/, name);
});
