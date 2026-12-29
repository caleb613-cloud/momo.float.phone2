// 角色卡「示例對話」：沒填跟以前一樣；填了只當語氣參考，不進整理記憶，匯入匯出、備份、舊版本都帶著
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { backupCharacterVersion, loadCharacterVersions } from "../../lib/character-version-storage";
import { loadCharacters, parseCharacterFromJson, saveCharacters } from "../../lib/character-storage";
import { loadChatSessions, pushChatMessage } from "../../lib/chat-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { assembleGroupPromptPayload } from "../../lib/llm-prompt-assembler";
import { exampleDialogueField, exampleDialogueSection } from "../../lib/example-dialogue";
import { createBackupBlob, importBackupBlob } from "../../lib/data-management/backup";
import { kvGet } from "../../lib/kv-db";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";

const LINE = "{{user}}：在幹嘛\n{{char}}：修窗戶，順便等妳";
const setup = (exampleDialogue?: string) => {
  const kit = newChar({ persona: "話不多" });
  saveCharacters(loadCharacters().map(c => (c.id === kit.id ? { ...c, exampleDialogue } : c)));
  return kit;
};
const chat = async ({ id, sid }: { id: string; sid: string }) => {
  const history = [{ id: "m", sessionId: sid, role: "user", content: "嗨", createdAt: "2026-05-01T04:00:00.000Z" }];
  const text = JSON.stringify((await buildChatPromptMessages(loadChatSessions().find(s => s.id === sid)!, history as never)).llmMessages);
  return text.replaceAll(id, "ID").replaceAll(sid, "SID");
};

test("私聊：填了就附上規則和換好名字的內容；空白跟沒有這一欄一樣", async () => {
  const text = await chat(setup(LINE));
  assert.ok(text.includes("修窗戶，順便等妳") && !text.includes("{{char}}"));
  for (const rule of ["只學用詞、句長和停頓", "禁止照抄裡面的句子", "禁止當成發生過的事", "禁止沿用裡面的情節"]) assert.ok(text.includes(rule), rule);
  assert.equal(text.split("<example_dialogue>").length, 2, "只放一次");
  assert.ok(!(await chat(setup("  "))).includes("example_dialogue"));
  assert.equal(exampleDialogueSection({ name: "甲" }), "");
});

test("群聊：各放在自己那一塊", () => {
  const { id } = setup(LINE), first = loadCharacters().find(c => c.id === id)!;
  const member = (character: typeof first) => ({ character, worldBooks: [] });
  const preset = { id: "p", name: "p", prompts: [{ identifier: "charDescription", name: "d", role: "system", content: "", marker: true, enabled: true }, { identifier: "chatHistory", name: "h", role: "system", content: "", marker: true, enabled: true }] };
  const out = assembleGroupPromptPayload({ members: [member(first), member({ ...first, id: "b", name: "小北", exampleDialogue: undefined })], history: [], preset, regexes: [], userIdentity: null, appId: "group_chat", appTags: ["group_chat", "text"] } as never) as { content: unknown }[];
  const text = out.map(m => String(m.content)).join("\n"), b = text.slice(text.indexOf('<member name="小北">'));
  assert.ok(text.includes("修窗戶")); assert.ok(b.length > 5 && !b.includes("修窗戶"));
});

test("整理記憶的那次呼叫看不到示例對話", async () => {
  const { id, sid } = setup(LINE); setModel(() => "[]");
  for (let i = 0; i < 30; i++) pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content: `第${i}句` } as never);
  await runSummarizationPipeline(id, "阿澈");
  assert.ok(calls.length > 0); assert.ok(!calls.join("").includes("修窗戶"));
});

test("只有自己開口的地方讀這一欄；記憶、總結、搜尋的檔案都沒有", () => {
  const root = resolve(__dirname, "../../lib");
  const users = readdirSync(root).filter(f => /\.ts$/.test(f) && /exampleDialogue/.test(readFileSync(resolve(root, f), "utf8"))).sort();
  // mascot-tools：小助手幫忙看角色卡時照卡上寫的列出來；prompt-slim：聊天時只看裡面有沒有外語，不會送出去
  assert.deepEqual(users, ["character-storage.ts", "character-types.ts", "companion-line.ts", "example-dialogue.ts", "float-invites.ts", "focus.ts", "future-letters.ts", "llm-prompt-assembler.ts", "mascot-tools.ts", "prompt-slim.ts", "threads-reply-engine.ts"]);
});

test("匯入：自家欄位、外部卡的 mes_example；沒有就不帶欄位；場景略過，不塞進人設", () => {
  const read = (obj: unknown) => parseCharacterFromJson(JSON.stringify(obj))!;
  assert.equal(read({ name: "甲", exampleDialogue: LINE }).exampleDialogue, LINE);
  assert.equal(read({ spec: "chara_card_v2", data: { name: "甲", description: "x", mes_example: "<START>\n{{char}}：早\n<START>\n{{char}}：晚" } }).exampleDialogue, "{{char}}：早\n\n{{char}}：晚");
  assert.ok(!("exampleDialogue" in read({ name: "甲", mes_example: "" })), "覆蓋匯入不會洗掉原有的");
  assert.deepEqual(exampleDialogueField({ exampleDialogue: 3 }), {});
  const skipped = read({ name: "甲", mes_example: "早", scenario: "雨夜" });
  assert.equal(skipped.exampleDialogue, "早"); assert.doesNotMatch(JSON.stringify(skipped), /雨夜/);
});

test("備份還原、舊版本都帶著；舊資料沒有這一欄照樣讀", async () => {
  (globalThis as { FileReader?: unknown }).FileReader ??= class {
    onload: ((event: { target: { result: ArrayBuffer } }) => void) | null = null;
    readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then(result => this.onload?.({ target: { result } })); }
  };
  (window as { location?: unknown }).location ??= { origin: "http://test" };
  const { id } = setup(LINE), now = () => loadCharacters().find(c => c.id === id)!;
  backupCharacterVersion(now(), "manual", "x");
  assert.equal(loadCharacterVersions(id)[0].data.exampleDialogue, LINE);
  const { blob } = await createBackupBlob(["characters"]);
  saveCharacters(loadCharacters().map(({ exampleDialogue: _gone, ...c }) => c));
  assert.equal(now().exampleDialogue, undefined);
  await importBackupBlob(blob, ["characters"], { overwrite: true });
  // 還原後 App 會重新載入；這裡直接看存下來的那份
  const saved = JSON.parse(kvGet("ai_phone_characters_v1")!) as { id: string; exampleDialogue?: string }[];
  assert.equal(saved.find(c => c.id === id)!.exampleDialogue, LINE);
});
