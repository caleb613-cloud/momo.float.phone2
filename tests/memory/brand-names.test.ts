// 給角色看的大陸 App 名稱換成台灣常用的：聊天是 LINE、查手機是 Threads 和 Reels；舊存檔、舊寫法照讀，真的連微信的功能不動
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { BUILTIN_PHONE_WORKFLOWS } from "../../lib/builtin-phone-workflows";
import { CHECKPHONE_APP_SPECS } from "../../lib/checkphone-config";
import { BRAND_LINES, currentPresetName } from "../../lib/preset-brand-lines";
import { currentPresetText } from "../../lib/preset-current";
import { toolNameMatches } from "../../lib/tool-storage";
import { mountFile } from "./helpers/mount-file";

test("出廠預設、查手機的動作都不再寫微信、微博、抖音；豆瓣、B 站、朋友圈照舊", () => {
  const all = createBuiltinPreset().prompts.map(p => `${p.name}\n${p.content}`).join("\n");
  assert.doesNotMatch(all, /微信|微博|抖音/); assert.match(all, /豆瓣/); assert.match(all, /B站/); assert.match(all, /朋友圈/);
  assert.doesNotMatch(JSON.stringify(BUILTIN_PHONE_WORKFLOWS), /微信|微訊/);
  assert.deepEqual([CHECKPHONE_APP_SPECS.weibo.label, CHECKPHONE_APP_SPECS.douyin.label], ["Threads", "Reels"]);
});

test("存著舊版的送出時換新，自己改過的行不動；條目名稱只換顯示", () => {
  for (const [id, pairs] of Object.entries(BRAND_LINES)) for (const [old, fresh] of pairs) { assert.ok(currentPresetText(id, old).startsWith(fresh), id); assert.equal(currentPresetText(id, `${old}我加的`), `${old}我加的`); }
  assert.equal(currentPresetName("▸ 查手機·微博"), "▸ 查手機·Threads"); assert.equal(currentPresetName("我的微博規則"), "我的微博規則");
});

test("角色照以前的對話喊舊的動作名字也認得，別的動作不會被認錯", () => {
  const who = { userName: "小滿", characterName: "阿澈" }, name = BUILTIN_PHONE_WORKFLOWS.find(t => t.id === "builtin_phone_lookup_wechat_contacts")!.name;
  assert.ok(toolNameMatches(name, "檢視小滿LINE聯絡人", who)); assert.ok(toolNameMatches(name, "檢視小滿微信聯絡人", who)); assert.ok(!toolNameMatches(name, "檢視小滿微信訊息列表", who));
});

test("Reels 頁：以前存的帳號帶著抖音號也不會重複寫", () => {
  const page = mountFile("components/checkphone/checkphone-douyin-page.tsx", "formatProfileHandle");
  for (const handle of ["che", "抖音號：che", "抖音號:che", "Reels帳號：che", "帳號：che", "@che"]) assert.equal(page.out.formatProfileHandle(handle), "@che", handle);
});

test("解析 #首頁／#我的：新舊寫法都讀", () => {
  const engine = readFileSync("lib/checkphone-engine.ts", "utf8");
  for (const word of ["首頁Threads", "首頁微博", "我的Threads", "我的微博"]) assert.ok(engine.includes(`extractTopLevelTaggedBlocks(source, "${word}")`), word);
  assert.match(engine, /profileFields\["Reels帳號"\] \|\| profileFields\["抖音號"\]/);
});
