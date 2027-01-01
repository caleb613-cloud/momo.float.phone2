// 「現實世界」的世界觀補充：沒填一字不差，有填每個帶世界觀的地方剛好一次，群聊各歸各的（假 API，看實際送出的內容）
import "./helpers/env";
import "./helpers/fake-idb";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { CHAR, CHAR_NAME, OTHER, OTHER_NAME, USER_NAME, restedPlaces, sentFrom, setupRested, type Place } from "./helpers/rested-places";
import type { Captured } from "./helpers/her-setup";
import { createBackupBlob, importBackupBlob } from "../../lib/data-management/backup";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";
import { defaultRealWorldCharacter, loadRealWorldSettings, REAL_WORLD_KEY, saveRealWorldSettings, WORLD_NOTE_MAX, WORLD_VIEWS, type RealWorldCharacter } from "../../lib/real-world/types";
import { buildCompanionContext } from "../../lib/companion-context";
import { mountFile } from "./helpers/mount-file";
import * as rw from "../../lib/real-world/types";

(globalThis as { FileReader?: unknown }).FileReader ??= class {
  onload: ((event: { target: { result: ArrayBuffer } }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then(result => this.onload?.({ target: { result } }), error => this.onerror?.(error)); }
};
(window as { location?: unknown }).location ??= { origin: "http://test" };

const sink: Captured[] = [];
let places: Place[] = [];
before(async () => { await setupRested(sink); places = await restedPlaces(); });
const set = (id: string, over: Partial<RealWorldCharacter>) => { const s = loadRealWorldSettings(); saveRealWorldSettings({ ...s, characters: { ...s.characters, [id]: { ...defaultRealWorldCharacter(), ...over } } }); };
const times = (text: string, part: string) => text.split(part).length - 1;
const HIS = "手機是現在的聯絡，\n{{user}}抽到卡就算見到{{char}}", HIS_SENT = `手機是現在的聯絡，\n${USER_NAME}抽到卡就算見到${CHAR_NAME}`;
const THEIRS = "{{char}}住在海邊的鎮上", THEIRS_SENT = `${OTHER_NAME}住在海邊的鎮上`;
/** 會帶世界觀的地方；其他想像類、不帶世界觀的 App 不帶補充 */
const WITH = ["專訪", "私聊", "私聊通話", "私聊他先開口", "私聊線下", "群聊", "日記", "小紅書貼文", "朋友圈貼文", "劇情", "多人劇情", "漫卷續寫與選項", "行事曆", "時光信", "慢信回信", "夢境", "脆", "陪專注", "背單字", "他看妳手機", "主動邀約"];
const SHARED = ["群聊", "多人劇情"];

test("有填：該帶的地方剛好一次、名字換好、換行照原樣；不該帶的不帶；群聊、多人劇情各寫各的", async () => {
  set(CHAR, { worldView: "parallel", worldNote: HIS }); set(OTHER, { worldView: "same", worldNote: THEIRS });
  assert.deepEqual(WITH.filter(name => !places.some(place => place.name === name)), []);
  for (const place of places) {
    const sent = await sentFrom(sink, place);
    assert.equal(sent.length, 1, `${place.name} 只送一次`);
    assert.equal(times(sent[0], HIS_SENT), WITH.includes(place.name) ? 1 : 0, place.name);
    assert.equal(times(sent[0], THEIRS_SENT), SHARED.includes(place.name) ? 1 : 0, `${place.name} 別人的`);
    if (SHARED.includes(place.name)) for (const [name, text] of [[CHAR_NAME, HIS_SENT], [OTHER_NAME, THEIRS_SENT]]) assert.match(sent[0].slice(0, sent[0].indexOf(text)).split("\n").at(-1)!, new RegExp(`只用在${name}身上[^\\n]*$`));
  }
});

test("每種世界觀都帶，本體也一樣；沒填、只有空白時，跟沒有這一欄的舊資料一字不差", async () => {
  const at = (name: string) => places.find(place => place.name === name)!;
  for (const { id } of WORLD_VIEWS) for (const name of ["私聊", "群聊", "劇情", "陪專注"]) {
    set(CHAR, { worldView: id, worldNote: HIS }); set(OTHER, { worldView: id });
    assert.equal(times((await sentFrom(sink, at(name)))[0], HIS_SENT), 1, `${id} ${name}`);
    set(CHAR, { worldView: id }); const plain = (await sentFrom(sink, at(name)))[0];
    const s = JSON.parse(kvGet(REAL_WORLD_KEY)!); assert.ok(!("worldNote" in s.characters[CHAR]));
    s.characters[CHAR].worldNote = " \n　"; kvSet(REAL_WORLD_KEY, JSON.stringify(s));
    const blank = (await sentFrom(sink, at(name)))[0];
    const still = (text: string) => text.replace(/\d{1,2}:\d{2}/g, "時刻");
    assert.equal(still(blank), still(plain), `${id} ${name}`); assert.ok(!blank.includes("世界觀補充"));
  }
});

test("她選了見面方式時，那一句寫明照補充；沒填就不寫", () => {
  const line = () => buildCompanionContext(CHAR, USER_NAME).split("\n").find(text => text.startsWith("你們能不能見面"))!;
  set(CHAR, { worldView: "same", meetMode: "no" }); const plain = line();
  set(CHAR, { worldView: "same", meetMode: "no", worldNote: HIS });
  assert.equal(line(), `${plain}（世界觀補充寫的不同時，照補充）`);
});

test("畫面：每種世界觀都有這一格，換世界觀不清掉；最多 2000 字，到了會說；存檔也只留 2000 字、表情不切半", () => {
  set(CHAR, { worldView: "parallel", relationNote: "鄰居", worldNote: HIS });
  const fields = mountFile("components/real-world/world-view-fields.tsx", "WorldViewFields", { "@/lib/real-world/types": rw, "@/components/ui/auto-resizing-textarea": { AutoResizingTextarea: "box" } });
  const saved = () => loadRealWorldSettings().characters[CHAR];
  const view = () => fields.render({ value: { worldView: saved().worldView, worldNote: saved().worldNote ?? "" }, onChange: (patch: object) => set(CHAR, { ...saved(), ...patch }) }) as any[];
  for (const { id, label } of WORLD_VIEWS) {
    view().find(node => node.type === "button" && node.props.children[0].props.children === label)!.props.onClick();
    assert.deepEqual([saved().worldView, saved().worldNote, saved().relationNote], [id, HIS, "鄰居"]);
    assert.equal(view().find(node => node.type === "box")!.props.maxLength, WORLD_NOTE_MAX);
  }
  const hint = () => view().find(node => node.props.className === "rw-hint")!.props.children;
  view().find(node => node.type === "box")!.props.onChange(`${"字".repeat(1999)}🌊多的`);
  assert.equal(saved().worldNote, "字".repeat(1999)); assert.match(hint(), /1999\/2000 字/);
  view().find(node => node.type === "box")!.props.onChange("字".repeat(2100)); assert.equal(saved().worldNote!.length, 2000); assert.match(hint(), /已經到上限 2000 字/);
  view().find(node => node.type === "box")!.props.onChange(""); assert.ok(!("worldNote" in saved())); assert.match(hint(), /最多 2000 字/);
});

test("備份帶得到、還原得回來；舊備份沒有這一欄也讀得到", async () => {
  set(CHAR, { worldView: "parallel", worldNote: HIS });
  const { blob } = await createBackupBlob(["settings"]);
  kvRemove(REAL_WORLD_KEY); await importBackupBlob(blob, ["settings"], { overwrite: true });
  assert.equal(loadRealWorldSettings().characters[CHAR].worldNote, HIS);
  kvSet(REAL_WORLD_KEY, JSON.stringify({ characters: { [CHAR]: { worldView: "same", relationNote: "鄰居", worldNote: 3 } } }));
  assert.deepEqual([loadRealWorldSettings().characters[CHAR].worldNote, loadRealWorldSettings().characters[CHAR].relationNote], [undefined, "鄰居"]);
});
