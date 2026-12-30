// 角色編輯裡的「世界觀」（含補充、能不能見面）：跟「現實世界」同一份、按儲存才寫、只寫改過的（真的頁面狀態、真的設定存檔）
import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as store from "../../lib/character-storage";
import type { Character } from "../../lib/character-types";
import * as time from "../../lib/character-time";
import * as versions from "../../lib/character-version-storage";
import * as relationship from "../../lib/real-world/relationship";
import * as rw from "../../lib/real-world/types";
import { mountFile } from "./helpers/mount-file";

type Rec = Record<string, any>;
const APP = "components/phone-character-app.tsx";
const make = (name: string): Character => ({ ...store.createCharacter({ name, persona: "原本的", avatar: null }), canvasX: 10, canvasY: 34 });
const REST = { city: "東京", relations: ["朋友"], relationNote: "同班", meetMode: "special" as const, meetNote: "週末", eraName: "星曆", eraYear: 3 };
const MEET = { meetMode: REST.meetMode, meetNote: REST.meetNote };
const put = (id: string, over: Partial<rw.RealWorldCharacter>) => { const s = rw.loadRealWorldSettings(); rw.saveRealWorldSettings({ ...s, characters: { ...s.characters, [id]: { ...rw.defaultRealWorldCharacter(), ...over } } }); };
const get = (id: string) => rw.loadRealWorldSettings().characters[id];

let a: Character, b: Character, notices: string[], failChars: boolean, failWorld: boolean;
beforeEach(() => {
  [a, b] = [make("周遠"), make("林澄")]; notices = []; failChars = false; failWorld = false;
  store.saveCharacters([a, b]); rw.saveRealWorldSettings(rw.defaultRealWorldSettings());
  put(a.id, { ...REST, worldView: "same" }); put(b.id, { worldView: "parallel", worldNote: "林澄的補充" });
});

const globals = () => ({ window, CustomEvent, console: { ...console, error() { } } });
function app() {
  const screen = mountFile(APP, "PhoneCharacterApp", {
    "@/lib/character-storage": { ...store, saveCharacters: (list: Character[]) => { if (failChars) throw new Error("滿了"); store.saveCharacters(list); } }, "@/lib/character-version-storage": versions,
    "@/lib/character-view": { orderCharacters: (list: unknown) => list }, "@/lib/character-world-storage": { loadCharacterWorldGroups: () => [], CHARACTER_WORLDS_UPDATED_EVENT: "world" },
    "@/lib/character-worldbook-transfer": { collectCharacterWorldBooks: () => [] }, "@/lib/kv-db": { kvGet: () => "" }, "@/lib/chat-storage": { loadChatContacts: () => [] },
    "@/lib/real-world/types": { ...rw, saveWorldViewValue: (id: string, patch: Partial<rw.WorldViewValue>) => { if (failWorld) throw new Error("滿了"); rw.saveWorldViewValue(id, patch); } },
  }, globals());
  return () => screen.render({ onNotice: (text: string) => notices.push(text) }).find(node => node.props.characters || node.props.char)!.props;
}
/** 編輯頁接在真的角色 App 上，照畫面給的 props 走 */
function editor(page: () => Rec) {
  const screen = mountFile(APP, "CharArchiveView", {
    "@/lib/character-storage": store, "@/lib/character-time": time, "@/lib/character-version-storage": versions, "@/lib/real-world/types": rw,
    "@/components/real-world/world-view-fields": { WorldViewFields: "WorldViewFields", MeetFields: "MeetFields" }, "@/components/ui/beauty-confirm-dialog": {},
    "@/components/character/signature-field": { useSignatureDraft: () => ({ dirty: false, value: {} }) }, "@/components/character/character-home": { usePortraitFly: () => null, portraitStyle: () => ({}), Portrait: "Portrait" },
  }, globals());
  const show = () => { screen.render(page()); return screen.render(page()); };
  const click = (text: string) => { const hit = show().find(node => node.type === "button" && [node.props.children].flat().join("").includes(text)); assert.ok(hit, text); hit.props.onClick(); };
  return {
    show, click, leave: screen.leave, world: () => show().find(node => node.type === "WorldViewFields")!.props, meet: () => show().find(node => node.type === "MeetFields")!.props,
    asked: () => show().some(node => String(node.props.message ?? "").includes("還沒儲存")),
    name: (value: string) => show().find(node => node.props.placeholder === "名字或代號")!.props.onChange({ target: { value } }),
  };
}

test("看到的就是「現實世界」那份；按儲存才寫，只換改過的，見面、關係、所在地和別的角色不變", () => {
  const page = app(); page().onEdit(a); const edit = editor(page);
  assert.deepEqual(edit.world().value, { worldView: "same", worldNote: "", ...MEET });
  edit.world().onChange({ worldNote: "抽到卡才算見面" });
  assert.equal(get(a.id).worldNote, undefined, "還沒按儲存");
  put(a.id, { ...REST, city: "大阪", worldView: "parallel" }); // 同時在現實世界改了城市和世界觀
  assert.deepEqual(edit.world().value, { worldView: "parallel", worldNote: "抽到卡才算見面", ...MEET }, "沒改過的那項跟著換，寫到一半的留著");
  edit.click("儲存"); edit.click("覆蓋現在的版本");
  assert.deepEqual(get(a.id), { ...rw.defaultRealWorldCharacter(), ...REST, city: "大阪", worldView: "parallel", worldNote: "抽到卡才算見面" });
  assert.equal(get(b.id).worldNote, "林澄的補充");
  assert.ok(!JSON.stringify(store.loadCharacters()).includes("抽到卡"), "不進角色卡");
  assert.ok(!JSON.stringify(versions.loadCharacterVersions(a.id)).includes("抽到卡"), "不進版本備份");
  edit.leave();
});

test("取消、放棄修改：會先問，一個字都不留；什麼都沒改就不問", () => {
  const before = JSON.stringify(rw.loadRealWorldSettings());
  const page = app(); page().onEdit(a); const edit = editor(page);
  edit.click("取消"); assert.equal(page().isEditing, false, "沒改直接離開");
  for (const patch of [{ worldView: "ai_self" }, { worldNote: "寫到一半" }, { meetMode: "no" }, { meetNote: "改到一半" }]) {
    page().onEdit(); edit.world().onChange(patch); edit.click("取消");
    assert.equal(page().isEditing, true); assert.ok(edit.asked(), "要問");
    page().onCancelEdit(); edit.show(); page().onEdit();
    assert.deepEqual(edit.world().value, { worldView: "same", worldNote: "", ...MEET });
    page().onCancelEdit(); edit.show();
  }
  assert.equal(JSON.stringify(rw.loadRealWorldSettings()), before);
  edit.leave();
});

test("新角色：真的存進去才寫、寫在他自己的編號上；沒存成、取消放置都不留", () => {
  const before = JSON.stringify(rw.loadRealWorldSettings());
  const page = app(); const start = () => { page().onCreate(0); const edit = editor(page); edit.name("許和"); edit.world().onChange({ worldView: "parallel", worldNote: "手機是現在的聯絡" }); edit.meet().onChange({ meetMode: "special" }); edit.meet().onChange({ meetNote: "只在燈會" }); edit.click("儲存"); edit.leave(); return page().pendingPlacementChar as Character; };
  const put1 = start();
  assert.equal(JSON.stringify(rw.loadRealWorldSettings()), before, "還沒放好就還沒寫");
  failChars = true; assert.throws(() => { page().onUpdateChars([...page().characters, put1]); page().onPlacementDone(put1); });
  assert.equal(JSON.stringify(rw.loadRealWorldSettings()), before, "角色沒存成");
  failChars = false; page().onClearPendingPlacement(); page().onPlacementDone(put1);
  assert.equal(get(put1.id), undefined, "取消以後不會再寫");
  const kept = start(); page().onUpdateChars([...page().characters, kept]); page().onPlacementDone(kept);
  assert.deepEqual(rw.worldViewValueOf(kept.id), { worldView: "parallel", worldNote: "手機是現在的聯絡", meetMode: "special", meetNote: "只在燈會" });
  assert.equal(get(a.id).worldView, "same"); assert.equal(get(b.id).worldNote, "林澄的補充");
});

test("存檔失敗：角色沒存成就不寫世界觀；世界觀沒寫成會說，留在編輯，再按一次就好", () => {
  const page = app(); page().onEdit(a); const edit = editor(page);
  edit.world().onChange({ worldView: "parallel" });
  failChars = true; edit.click("儲存"); assert.throws(() => edit.click("覆蓋現在的版本"));
  assert.equal(get(a.id).worldView, "same");
  failChars = false; failWorld = true; edit.click("儲存"); edit.click("覆蓋現在的版本");
  assert.equal(get(a.id).worldView, "same"); assert.match(notices.at(-1)!, /世界觀沒有存進去/);
  assert.equal(page().isEditing, true); assert.equal(edit.world().value.worldView, "parallel");
  failWorld = false; edit.click("儲存"); edit.click("覆蓋現在的版本");
  assert.equal(get(a.id).worldView, "parallel"); assert.equal(page().isEditing, false);
  edit.leave();
});

test("清空補充就真的拿掉；切換舊版本不動世界觀", () => {
  const page = app(); page().onEdit(b); const edit = editor(page);
  edit.world().onChange({ worldNote: "" }); edit.click("儲存"); edit.click("備份舊卡");
  assert.ok(!("worldNote" in get(b.id))); assert.equal(get(b.id).worldView, "parallel");
  put(b.id, { worldView: "same_far", worldNote: "新寫的" });
  page().onRestoreVersion(versions.loadCharacterVersions(b.id)[0]);
  assert.deepEqual(rw.worldViewValueOf(b.id), { worldView: "same_far", worldNote: "新寫的", meetMode: "", meetNote: "" });
  edit.leave();
});

test("能不能見面：跟「現實世界」同一份；只改見面就只寫見面，描述沒動就留著", () => {
  const page = app(); page().onEdit(a); const edit = editor(page);
  assert.deepEqual([edit.meet().value.meetMode, edit.meet().value.meetNote], ["special", "週末"]);
  edit.meet().onChange({ meetMode: "sometimes" });
  put(a.id, { ...REST, worldView: "same", meetNote: "改成燈會那天", relationNote: "鄰居" });
  edit.click("儲存"); edit.click("覆蓋現在的版本");
  assert.deepEqual(get(a.id), { ...rw.defaultRealWorldCharacter(), ...REST, worldView: "same", meetMode: "sometimes", meetNote: "改成燈會那天", relationNote: "鄰居" });
  edit.leave();
});

test("共用元件：兩種樣式選項一樣、按了回報同一個值；特殊方式才有描述格，本體沒有選項", () => {
  const fields = (name: string) => mountFile("components/real-world/world-view-fields.tsx", name, { "@/lib/real-world/types": rw, "@/lib/real-world/relationship": relationship, "@/components/ui/auto-resizing-textarea": { AutoResizingTextarea: "textarea" } });
  const base: rw.WorldViewValue = { worldView: "parallel", worldNote: "", meetMode: "special", meetNote: "燈會" };
  for (const name of ["WorldViewFields", "MeetFields"]) {
    const [world, card] = ["world", "card"].map(look => { const got: unknown[] = []; const nodes = fields(name).render({ look, value: base, onChange: (patch: unknown) => got.push(patch) }); const buttons = nodes.filter(node => node.type === "button"); buttons.forEach(node => node.props.onClick()); return { got, pressed: buttons.map(node => node.props["aria-pressed"]), limits: nodes.map(node => node.props.maxLength).filter(Boolean) }; });
    assert.deepEqual(world, card); assert.equal(world.pressed.filter(Boolean).length, 1);
    assert.deepEqual(world.limits, [name === "MeetFields" ? rw.MEET_NOTE_MAX : rw.WORLD_NOTE_MAX]);
  }
  const meet = fields("MeetFields"), count = (value: rw.WorldViewValue, type: string) => meet.render({ look: "card", value, onChange() { } }).filter(node => node.type === type).length;
  assert.equal(count({ ...base, meetMode: "yes" }, "textarea"), 0); assert.equal(count(base, "textarea"), 1); assert.equal(count({ ...base, worldView: "ai_self" }, "button"), 0);
});
