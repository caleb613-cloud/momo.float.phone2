// 新手路線第三輪：備份取消、空的歌、見面約定誰看得到、通話先開口、餘額不夠去哪加、關鍵字簡繁
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as calendarUtils from "../../lib/calendar-utils";
import { mountFile } from "./helpers/mount-file";
import { callIdleLabel } from "../../lib/call-idle-label";
import { downloadBackupBlob } from "../../lib/data-management/backup";
import { isWorldBookEntryActivated } from "../../lib/llm-prompt-assembler";
import { PAY_SHORT_HELP, payErrorHelp, payWithWalletAccount, transferCardToWalletBalance, loadWalletState } from "../../lib/wallet-storage";

const texts = (nodes: Array<{ props: Record<string, any> }>) => nodes.flatMap(node => [node.props.children].flat(3)).filter(x => typeof x === "string").join("｜");

test("備份：分享面板按取消會回報沒存；真的分享完才算好", async () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "navigator")!, create = URL.createObjectURL, revoke = URL.revokeObjectURL;
  let share: () => Promise<void> = async () => undefined;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent: "iPhone", platform: "iPhone", maxTouchPoints: 5, canShare: () => true, share: () => share() } });
  URL.createObjectURL = () => "blob:x"; URL.revokeObjectURL = () => undefined;
  const save = () => downloadBackupBlob(new Blob(["x"], { type: "application/zip" }), { createdAt: "2026-12-30T00:00:00.000Z" } as never, { nativeShareOnly: true });
  try {
    assert.equal(await save(), "done");
    share = async () => { throw new DOMException("cancel", "AbortError"); }; assert.equal(await save(), "cancelled");
    share = async () => { throw new Error("壞了"); }; await assert.rejects(save);
  } finally { Object.defineProperty(globalThis, "navigator", old); URL.createObjectURL = create; URL.revokeObjectURL = revoke; }
});

test("還原後檔案是空的歌：說檔案不在了，不當成在播；有檔案的照播", async () => {
  const notices: string[] = [], played: string[] = [];
  class Sound { src = ""; volume = 1; paused = true; currentTime = 0; duration = 0; addEventListener() { } pause() { } async play() { played.push(this.src); } }
  let size = 0, value: any;
  const host = mountFile("lib/music-context.tsx", "MusicProvider", {
    "./music-storage": { getAudioBlob: async () => (size < 0 ? null : new Blob(["a".repeat(size)])), markTrackPlayed: async () => undefined },
  }, { Audio: Sound, window: { dispatchEvent: (e: CustomEvent) => notices.push(e.detail), addEventListener() { }, removeEventListener() { }, localStorage }, URL: { createObjectURL: () => "blob:歌", revokeObjectURL() { } } });
  const view = () => { value = host.render({ children: null }).find(node => node.props.value)?.props.value; return value; };
  view(); view();
  const track = { id: "t1", title: "港口", artist: "", duration: 3 };
  for (const empty of [0, -1]) { size = empty; view().playTrack(track); await new Promise(r => setTimeout(r, 5)); assert.equal(notices.pop(), "「港口」的檔案不在了，請重新加入"); assert.equal(view().currentTrack, null); }
  assert.deepEqual(played, []);
  size = 3; view().playTrack(track); await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(played, ["blob:歌"]); assert.equal(view().currentTrack?.id, "t1"); assert.deepEqual(notices, []);
});

test("見面約定記在自己的日曆：說他平常看不到；一般行程、他的日曆不說", () => {
  const show = (mine: boolean, kind?: string) => texts(mountFile("components/calendar/event-edit-modal.tsx", "CalendarEventEditModal", { "@/lib/calendar-utils": calendarUtils, "@/components/ui/form": {} }).render({ mine, draft: { title: "", date: "2026-12-30", kind }, onChange() { }, onSave() { }, onDelete() { }, onClose() { } }));
  assert.match(show(true, "meetup"), /他平常看不到你的日曆。想讓他知道，要記在他的日曆。/);
  assert.doesNotMatch(show(true), /看不到/); assert.doesNotMatch(show(false, "meetup"), /看不到/);
});

test("通話：還沒人說話先提醒可以開口，說過就照舊；沒設語音寫在字幕上，三種通話都有、只在接通後", () => {
  const label = (spoken: boolean, typing = false) => callIdleLabel({ spoken, typing, normal: "通話中" });
  assert.deepEqual([label(false), label(false, true), label(true)], ["可以先說", "可以打字", "通話中"]);
  for (const [file, logs] of [["voice", 1], ["video", 1], ["group", 2]] as const) {
    const code = readFileSync(`components/chat/${file}-call-screen.tsx`, "utf8");
    assert.equal(code.split('{!hasVoice && callState !== "CONNECTING" && callState !== "ENDED" && <div className="call-subtitle"').length - 1, logs, file);
    assert.doesNotMatch(code, /setSubtitles[^;]*CALL_NO_VOICE_NOTE/);
  }
});

test("餘額不夠：說先按哪一顆；給工具看的錯誤照舊，其他錯誤不改", () => {
  const card = loadWalletState().cards[0];
  assert.match(transferCardToWalletBalance(card.id, card.balance + 5000).error!, /先按卡片下面的「轉入帳戶」，再按上面的「轉入」/);
  const byBalance = payWithWalletAccount({ amount: 9e8, title: "x" } as never), byCard = payWithWalletAccount({ amount: 9e8, title: "x", accountId: card.id } as never);
  assert.equal(byBalance.error, "餘額不足，無法完成付款。"); assert.equal(payErrorHelp(byBalance.error), PAY_SHORT_HELP.balance); assert.equal(payErrorHelp(byCard.error), PAY_SHORT_HELP.card);
  assert.equal(payErrorHelp("付款金額無效。"), "付款金額無效。"); assert.equal(payErrorHelp(undefined), undefined);
});

test("關鍵字簡繁：啟、裡、為、髮、麵、曆這類都對得到；單一個字不亂開", () => {
  const hit = (key: string, said: string, extra = {}) => isWorldBookEntryActivated({ uid: 1, key, content: "x", ...extra } as never, said);
  for (const [tw, cn] of [["開啟", "开启"], ["家裡", "家里"], ["為了", "为了"], ["偽裝", "伪装"], ["頭髮", "头发"], ["泡麵", "泡面"], ["日曆", "日历"], ["鬆餅", "松饼"], ["時鐘", "时钟"], ["乾淨", "干净"], ["隻身", "只身"], ["買東西", "买东西"]]) { assert.ok(hit(tw, `我在说${cn}的事`), `${tw}←${cn}`); assert.ok(hit(cn, `我在說${tw}的事`), `${cn}←${tw}`); }
  assert.ok(!hit("麵", "明天見面")); assert.ok(!hit("髮", "發現")); assert.ok(hit("麵", "吃麵")); assert.ok(!hit("頭髮", "頭痛發燒"));
  assert.ok(!hit("港口", "聊到頭髮", { keySecondary: "x" }));
  assert.ok(hit("開啟|關閉", "开启", { use_regex: true }));
});
