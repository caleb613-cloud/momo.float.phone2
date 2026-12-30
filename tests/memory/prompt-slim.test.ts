// 用不到的出廠說明不送：拉黑、雙語、第二份照片寫法。每一種用得到的情況都要照舊送。
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CHAT_BILINGUAL_PROMPT, DEFAULT_GROUP_CHAT_BILINGUAL_PROMPT, DEFAULT_OFFLINE_CHAT_BILINGUAL_PROMPT, SHORT_BILINGUAL } from "../../lib/bilingual-prompt-defaults";
import { saveCharLanguage } from "../../lib/char-language";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import * as chat from "../../lib/chat-storage";
import { generateGroupRawCompletion } from "../../lib/group-chat-engine";
import { splitBilingualText } from "../../lib/bilingual-text";
import { CHAT_BLACKLIST_RULE, mentionsForeignLanguage, PHOTO_SEE_ABOVE, slimChatPrompt } from "../../lib/prompt-slim";
import { loadBindingConfig, saveBindingConfig, saveWorldBooks } from "../../lib/settings-storage";

type Say = [string, string, object?];
const START = Date.now() - 3_600_000;
const messages = (sid: string, says: Say[]) => says.map(([role, content, more], i) => ({ id: `m${i}`, sessionId: sid, role, content, status: "sent", createdAt: new Date(START + i * 60_000).toISOString(), ...more }));
const HI: Say[] = [["user", "在嗎"], ["assistant", "在"], ["user", "今天好累"]];
const send = async (over: { says?: Say[]; session?: object; char?: object; tags?: string[]; prepare?: (id: string) => void } = {}) => {
  const { id, sid } = newChar({ name: "阿澈", persona: "倉庫管理員，話少。", ...over.char }); over.prepare?.(id);
  if (over.session) chat.saveChatSessions(chat.loadChatSessions().map(s => s.id === sid ? { ...s, ...over.session } : s));
  const session = chat.loadChatSessions().find(s => s.id === sid)!;
  return (await buildChatPromptMessages(session, messages(sid, over.says ?? HI) as never, { appTags: over.tags ?? ["chat", "text"], noLiveLocation: true } as never)).llmMessages.map(m => String(m.content)).join("\n");
};
const times = (text: string, part: string) => text.split(part).length - 1;
const RULE = "絕不能當成無事發生繼續若無其事地閒聊";

test("拉黑規則：沒有拉黑的事就不送；正被拉黑、剛解除、有被拒收的訊息、她提起、人設寫到都照舊整段送", async () => {
  const plain = await send();
  assert.equal(times(plain, RULE), 0); assert.doesNotMatch(plain, /chat_blacklist_instruction|拉黑/); assert.match(plain, /### 音樂分享指令/, "後面的指令還在");
  const event = (kind: "block" | "unblock", content: string): Say => ["system", content, { mediaData: { blacklistEvent: kind } }];
  const cases: Record<string, Parameters<typeof send>[0]> = {
    正被拉黑: { session: { isBlacklisted: true } },
    剛被拉黑: { says: [...HI, event("block", "私聊：小滿把阿澈私聊拉黑了，阿澈發出的訊息會被拒收")] },
    剛解除: { says: [...HI, event("unblock", "私聊：小滿解除了對阿澈的私聊拉黑，阿澈發出的訊息恢復正常接收")] },
    解除後又聊了幾輪: { says: [event("unblock", "私聊：小滿解除了對阿澈的私聊拉黑，阿澈發出的訊息恢復正常接收"), ...HI, ...HI, ...HI] },
    有被拒收的: { says: [["user", "嗯"], ["assistant", "聽我說", { status: "rejected" }], ["user", "好"]] },
    她提起: { says: [["user", "再這樣我就封鎖你"]] },
    人設寫到: { char: { persona: "以前被人拉黑過，很在意。" } },
  };
  for (const [name, over] of Object.entries(cases)) assert.equal(times(await send(over), RULE), 1, name);
});

test("拉黑規則：改過的照送；其他訊息有圖也看得到字", () => {
  const sent = CHAT_BLACKLIST_RULE.split("{{user}}").join("小滿"), one = (text: string, more: object[] = []) => { const list = [{ content: text }, ...more] as { content: unknown }[]; slimChatPrompt(list); return String(list[0].content); };
  assert.equal(one(`前面\n\n${sent}\n\n後面`), "前面\n\n後面");
  const mine = `前面\n\n${sent.replace("大機率", "一定")}\n\n後面`; assert.equal(one(mine), mine);
  assert.match(one(`前面\n\n${sent}`, [{ content: [{ type: "text", text: "你把我拉黑了？" }, { type: "image_url", image_url: { url: "x" } }] }]), /被拉黑狀態規則/);
  assert.match(one(`[拒收紅包] [拒收轉賬]\n${sent}`), /^\[拒收紅包\] \[拒收轉賬\]$/, "紅包的拒收不算");
});

test("雙語：看不出外語送短版，寫法一樣；人設、語言設定、世界書、聊天有外語都送完整版；改過的、關掉的照舊", async () => {
  const plain = await send();
  assert.equal(times(plain, SHORT_BILINGUAL.chat), 1); assert.equal(times(plain, DEFAULT_CHAT_BILINGUAL_PROMPT), 0);
  assert.equal(times(await send({ tags: ["chat", "offline"] }), SHORT_BILINGUAL.offline), 1); assert.equal(times(await send({ tags: ["chat", "voice"] }), SHORT_BILINGUAL.chat), 1);
  assert.deepEqual(splitBilingualText("See you.|晚點見。"), { original: "See you.", translated: "晚點見。" }, "短版教的格式畫面照樣認得");
  const cases: Record<string, Parameters<typeof send>[0]> = {
    人設寫外國人: { char: { persona: "美國人，在台灣開店。" } }, 人設整份英文: { char: { persona: "A quiet man who runs a small shop." } }, 名字是日文: { char: { name: "たける" } },
    設了語言: { prepare: id => saveCharLanguage(id, "日本語") }, 她要他講: { says: [["user", "用日文講一次晚安"]] }, 她打英文: { says: [["user", "how was your day today"]] }, 他講過: { says: [["assistant", "おはよう"], ["user", "早"]] },
  };
  for (const [name, over] of Object.entries(cases)) assert.equal(times(await send(over), DEFAULT_CHAT_BILINGUAL_PROMPT), 1, name);
  saveWorldBooks([{ id: "w", name: "設定", entries: [{ uid: "1", key: "", content: "家裡都說韓語。", comment: "", constant: true, disable: false, use_regex: false, position: 1, insertion_order: 1 }] }] as never);
  const bindings = loadBindingConfig(); saveBindingConfig({ ...bindings, globalDefaults: { ...bindings.globalDefaults, worldBookIds: ["w"] } });
  try { assert.equal(times(await send({ tags: ["chat", "offline"] }), DEFAULT_OFFLINE_CHAT_BILINGUAL_PROMPT), 1, "世界書"); } finally { saveBindingConfig(bindings); saveWorldBooks([]); }
  assert.match(await send({ session: { bilingualTranslationPrompt: "我自己寫的雙語規則" } }), /我自己寫的雙語規則/);
  assert.doesNotMatch(await send({ session: { bilingualTranslationEnabled: false } }), /雙語/);
  assert.equal(mentionsForeignLanguage(["倉庫管理員，話少。OK", "wifi 壞了", undefined, ""]), false);
});

test("照片寫法：私聊、群聊第二份指回上面；上面那份還在；朋友圈自己那份不動", async () => {
  const plain = await send();
  // 朋友圈那邊兩行（參考圖、描述）併成一行，一樣指回上面（lib/prompt-once.ts）
  const see = "照片要不要用參考圖、描述怎麼寫，都照上面「發照片」的寫法";
  assert.equal(times(plain, "描述開頭寫清楚誰入鏡"), 1); assert.equal(times(plain, see), 1); assert.equal(times(plain, "就使用參考圖"), 1);
  assert.ok(plain.indexOf("### 發照片") < plain.indexOf("描述開頭寫清楚誰入鏡") && plain.indexOf("描述開頭寫清楚誰入鏡") < plain.indexOf(see));
  const { id } = newChar(), gid = chat.createGroupSession("倉庫群", [id]).id, group = chat.loadChatSessions().find(s => s.id === gid)!;
  const real = globalThis.fetch; let sent = "";
  globalThis.fetch = (async (url: string, init: { body: string }) => { sent ||= init.body; return real(url, init as never); }) as never; setModel(() => "[阿澈]: 早");
  try { await generateGroupRawCompletion(group, messages(gid, HI) as never, { appTags: ["group_chat", "text"] } as never).catch(() => undefined); } finally { globalThis.fetch = real; }
  assert.equal(times(sent, "描述開頭寫清楚誰入鏡"), 1); assert.equal(times(sent, see), 1); assert.match(sent, /【雙語】/); assert.equal(times(sent, DEFAULT_GROUP_CHAT_BILINGUAL_PROMPT.split("\n")[0]), 0);
  const alone = [{ content: "- 描述開頭寫清楚誰入鏡、誰拍的：甲\n- 描述開頭寫清楚誰入鏡、誰拍的：甲" }]; slimChatPrompt(alone); assert.doesNotMatch(alone[0].content, /照上面/, "前面沒有發照片那段就不指");
});
