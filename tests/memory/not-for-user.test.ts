// 會寫到她的 App：整包一定有「禁止替她決定或說話」；已經有不代寫那句的不講第二次
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { loadChatAppSettings, saveChatAppSettings } from "../../lib/chat-storage";
import { loadCoCreateSession } from "../../lib/cocreate-storage";
import { previewVnPromptPayload } from "../../lib/vn-engine";
import { previewLetterPrompt } from "../../lib/future-letters";
import { previewDiaryEntryPromptPayload } from "../../lib/diary-entry-engine";
import { previewCoCreatePromptPayload } from "../../lib/cocreate-engine";
import { previewInterviewMagazinePromptPayload } from "../../lib/interview-magazine-engine";
import { previewStoryPromptPayload } from "../../lib/story-engine";

type Any = any;
const letter = (id: string) => ({ id: "l", characterId: id, body: "你好嗎", writtenAt: "2026-12-01T04:00:00.000Z", deliverOn: "2026-12-05", title: "", delivered: true, from: "user" }) as Any;
const talk = (mode: string) => (id: string) => previewInterviewMagazinePromptPayload({ theme: "燈塔", characterIds: [id], mode, question: "最近好嗎", transcript: [] } as Any);
const APPS: [string, (id: string) => Promise<unknown>][] = [
  ["漫卷", id => previewVnPromptPayload(id, [])], ["時光信", id => previewLetterPrompt(id, { note: "想你" })], ["回信", id => previewLetterPrompt(id, { replyTo: letter(id) })],
  ["日記", id => previewDiaryEntryPromptPayload(id, [])],
  ["在場開場", talk("opening")], ["在場主持", talk("host")], ["在場回答", talk("answer")], ["在場成稿", talk("article")],
];
const RULE = /禁止替小晴決定或說話|禁止代寫(?:使用者|小晴)的想法|\*\*不代寫(?:使用者|小晴)\*\*/g;
const count = (seen: unknown) => ((JSON.stringify((seen as Any).messages)).match(RULE) ?? []).length;
const setup = (houseProse: boolean) => {
  saveUserIdentities([{ id: "me", name: "小晴" } as Any]); const { id } = newChar();
  const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "me" } });
  saveChatAppSettings({ ...loadChatAppSettings(), houseProse }); return id;
};
for (const on of [true, false]) test(`內建文風${on ? "開" : "關"}：每個 App 剛好一次`, async () => {
  for (const [name, look] of APPS) assert.equal(count(await look(setup(on))), 1, name);
});
test("共創是兩個人一起寫：不加這句", async () => {
  for (const on of [true, false]) for (const mode of ["write", "discuss"] as const) assert.doesNotMatch(JSON.stringify((await previewCoCreatePromptPayload(loadCoCreateSession(setup(on), true), mode)).messages), /禁止替小晴決定或說話/);
});
test("劇情本來就有：不多加", async () => {
  for (const on of [true, false]) { const id = setup(on), seen = await previewStoryPromptPayload(id, [{ id: "h", sessionId: "none", role: "user", rawContent: "推門", characterId: id, createdAt: "2026-12-20T04:00:00.000Z" }] as Any); assert.doesNotMatch(JSON.stringify(seen.messages), /禁止替小晴決定或說話/); }
});
