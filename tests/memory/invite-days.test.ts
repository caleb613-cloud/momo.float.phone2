// 主動約你：天數可以自己填；說明照能不能見面寫；信的開關兩邊同一份
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { FLOAT_INVITE_PREFS_KEY, INVITE_DEFAULT_INTERVAL, getInviteInterval, inviteWayText, setInviteInterval } from "../../lib/float-invites";
import { loadRealWorldSettings, saveRealWorldSettings } from "../../lib/real-world/types";
import { FUTURE_LETTERS_UPDATED_EVENT } from "../../lib/future-letters";
import { isHisLettersOn, setHisLettersOn } from "../../lib/his-letters";
import { kvSet } from "../../lib/kv-db";

test("天數：原本的 3、5、7、關閉照舊，1～60 可以自己填，其他的不收", () => {
  const { id } = newChar();
  assert.equal(getInviteInterval(id), INVITE_DEFAULT_INTERVAL);
  for (const days of [3, 5, 7, 0, 1, 12, 60]) { setInviteInterval(id, days); assert.equal(getInviteInterval(id), days); }
  for (const days of [61, -1, 2.5, NaN]) { setInviteInterval(id, days); assert.equal(getInviteInterval(id), 60); }
  kvSet(FLOAT_INVITE_PREFS_KEY, JSON.stringify({ [id]: "壞掉" })); assert.equal(getInviteInterval(id), INVITE_DEFAULT_INTERVAL);
});

test("說明照能不能見面寫：不能見面時講清楚約的是線上的事", () => {
  const { id } = newChar();
  const say = (meetMode: string, meetNote = "") => {
    const settings = loadRealWorldSettings();
    saveRealWorldSettings({ ...settings, characters: { ...settings.characters, [id]: { ...(settings.characters[id] ?? {}), meetMode, meetNote } } } as never);
    return inviteWayText(id);
  };
  assert.match(say("yes"), /約你出門/);
  assert.match(say("no"), /線上的事/); assert.doesNotMatch(say("no"), /出門/);
  assert.match(say("sometimes"), /有時約見面，有時約線上/);
  assert.match(say("special", "只能在夢裡見"), /照你們能見面的方式/);
});

test("信的開關：一邊改，另一邊收得到通知", () => {
  const { id } = newChar();
  let told = 0;
  window.addEventListener(FUTURE_LETTERS_UPDATED_EVENT, () => { told += 1; });
  setHisLettersOn(id, false);
  assert.equal(told, 1); assert.equal(isHisLettersOn(id), false);
});
