// 平常的用法：聊了一陣子才改名。記憶、行程照當時的名字寫，改名後不能變成在說別人
import { newChar } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { formatCoreMemories, formatLongTermMemories } from "../../lib/memory-injector";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadUserIdentities, saveUserIdentities } from "../../lib/settings-storage";
import { FORMER_NAMES_KEY } from "../../lib/former-names";
import { loadUserPlanContext, namesUser } from "../../lib/schedule-user-plan";
import { createBackupBlob, importBackupBlob } from "../../lib/data-management/backup";
import { kvGet, kvRemove } from "../../lib/kv-db";
import type { MemoryEntry } from "../../lib/memory-types";

(globalThis as { FileReader?: unknown }).FileReader ??= class {
    onload: ((event: { target: { result: ArrayBuffer } }) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then(result => this.onload?.({ target: { result } }), error => this.onerror?.(error)); }
};
(window as { location?: unknown }).location ??= { origin: "http://test" };

let id = "";
const at = new Date(Date.now() - 86_400_000).toISOString();
const memory = (content: string, characterId = id) => [{ id: "m", characterId, sourceApp: "chat", type: "long_term", content, importance: 0.5, createdAt: at, updatedAt: at } as MemoryEntry];
const callUser = (name: string) => saveUserIdentities([{ ...loadUserIdentities()[0], id: "me", name } as never]);
const callHim = (name: string, who = id) => saveCharacters(loadCharacters().map(item => item.id === who ? { ...item, name } : item));
beforeEach(() => {
    kvRemove(FORMER_NAMES_KEY);
    ({ id } = newChar({ name: "周遠" }));
    saveCharacters([{ ...loadCharacters()[0], id, name: "周遠" }, { ...loadCharacters()[0], id: "other", name: "林澄" }]);
    saveUserIdentities([{ id: "me", name: "林小滿" } as never]);
    kvRemove(FORMER_NAMES_KEY);
});

test("她改名後：想起的記憶裡是舊名字時註明是同一個人；一個字一個字打的半截不算；沒寫到舊名字的一字不差", () => {
    const text = "我答應小滿週末陪她去看海";
    const before = formatLongTermMemories(memory(text));
    for (const typed of ["林小", "林", "", "阿", "阿寧"]) callUser(typed);
    assert.equal(formatLongTermMemories(memory(text)), `${before}\n（「小滿」是阿寧以前的名字，是同一個人，不是別人。）`);
    assert.match(formatCoreMemories(memory("林小滿怕打雷")), /「林小滿」是阿寧以前的名字/);
    assert.equal(formatCoreMemories(memory("她怕打雷")), "- 她怕打雷");
    callUser("林小滿");
    assert.equal(formatLongTermMemories(memory(text)), before, "改回來就不用說");
});

test("角色改名：自己的、別的角色的記憶都認得；直接改快取裡的物件再存也算；現在有別人叫那個名字就不說", () => {
    const list = loadCharacters(); list[0].name = "顧言"; saveCharacters(list);
    assert.match(formatLongTermMemories(memory("周遠幫我搬家", "other")), /「周遠」是顧言以前的名字/);
    assert.match(formatLongTermMemories(memory("她叫我周遠")), /「周遠」是顧言以前的名字/);
    callHim("周遠", "other");
    assert.ok(!formatLongTermMemories(memory("周遠幫我搬家")).includes("以前的名字"), "分不出是誰");
    saveCharacters(loadCharacters().filter(item => item.id === id)); callHim("顧念");
    assert.deepEqual(Object.keys(JSON.parse(kvGet(FORMER_NAMES_KEY)!).characters), [id], "刪掉的角色不留");
});

test("改名前排的行程還是跟她一起的；別的角色現在叫那個名字就不算", () => {
    callUser("阿寧");
    assert.equal(namesUser("和小滿看海", loadUserPlanContext(id)), true);
    assert.equal(namesUser("和阿寧看海", loadUserPlanContext(id)), true);
    callHim("林小滿", "other");
    assert.equal(namesUser("和林小滿看海", loadUserPlanContext(id)), false);
});

test("備份帶得到：還原到空的手機照樣認得舊名字", async () => {
    callUser("阿寧");
    const saved = kvGet(FORMER_NAMES_KEY);
    const { blob } = await createBackupBlob(["characters"]);
    kvRemove(FORMER_NAMES_KEY);
    await importBackupBlob(blob, ["characters"], { overwrite: true });
    assert.equal(kvGet(FORMER_NAMES_KEY), saved);
});
