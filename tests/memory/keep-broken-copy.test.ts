// 整份存檔讀不懂：原文逐字另存好了才蓋；不重複存、不蓋掉先留的；另存不了就不動原檔（假的 kv，和哪個 App 無關）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import * as keep from "../../lib/keep-unreadable";

const KEY = "app_state", COPY = "app_state_broken";
const BAD = '{"notes":[{"text":"字\\u0000🌸\n還沒寫完';
const wait = () => new Promise(resolve => setImmediate(resolve));

function rig(first: string | null) {
    const store = new Map<string, string>(), notices: string[] = [], checked: string[] = [];
    if (first !== null) store.set(KEY, first);
    const box = { fail: false, gate: null as Promise<void> | null, writes: [] as string[] };
    const { out } = mountFile("lib/keep-broken-copy.ts", "guardBrokenSave", {
        "./keep-unreadable": keep,
        "./kv-db": {
            kvGet: (key: string) => store.get(key) ?? null,
            kvSet: (key: string, value: string) => { box.writes.push(key); store.set(key, value); },
            kvSetAsync: async (key: string, value: string) => { box.writes.push(key); store.set(key, value); await box.gate; if (box.fail) throw new Error("QuotaExceededError"); },
        },
        "./storage-health": { noticeSaveError: (err: Error) => notices.push(err.message) },
    }, { console: { warn() { } } });
    const save = out.guardBrokenSave({ key: KEY, copyKey: COPY, what: "測試", readable: (raw: string) => { checked.push(raw); return Array.isArray(JSON.parse(raw)); } });
    const copies = () => Object.values(JSON.parse(store.get(COPY) ?? "{}"));
    return { store, notices, checked, box, save, copies };
}

test("壞檔：原文逐字另存好了，新的才蓋上去；等的時候讀得到新的那份", async () => {
    for (const bad of [BAD, "{}", "null"]) {
        const a = rig(bad);
        let open!: () => void; a.box.gate = new Promise(resolve => { open = resolve; });
        a.save.write("[1]"); a.save.write("[1,2]"); await wait();
        assert.equal(a.store.get(KEY), bad);
        assert.equal(a.save.read(), "[1,2]");
        open(); await wait();
        assert.equal(a.store.get(KEY), "[1,2]");
        assert.deepEqual(a.copies(), [bad]);
        assert.deepEqual(a.box.writes, [COPY, KEY]);
    }
});

test("檔案正常、還沒有檔案：不另存；確認過的不重複檢查", async () => {
    const a = rig("[]"); a.save.ok(a.save.read());
    for (let i = 0; i < 3; i++) a.save.write(`[${i}]`);
    const b = rig(null); b.save.write("[1]");
    const c = rig("[]"); c.save.write("[1]"); c.save.write("[2]");
    await wait();
    assert.deepEqual([a.checked, b.checked, c.checked], [[], [], ["[]"]]);
    assert.deepEqual([a.box.writes, b.box.writes, c.box.writes], [[KEY, KEY, KEY], [KEY], [KEY, KEY]]);
});

test("同一份只留一份；另一份壞檔往後排，最多三份，先留的不動", async () => {
    const a = rig(null);
    for (const bad of ["壞1", "壞1", "壞2", "壞3", "壞4"]) { a.store.set(KEY, bad); a.save.write("[1]"); await wait(); assert.equal(a.store.get(KEY), "[1]"); }
    assert.deepEqual(a.copies(), ["壞1", "壞2", "壞3"]);
});

test("另存失敗：原檔不動、有說明，畫面照新的走；下次存檔再試就成功", async () => {
    const a = rig(BAD); a.box.fail = true;
    a.save.write("[1]"); await wait();
    assert.equal(a.store.get(KEY), BAD);
    assert.equal(a.save.read(), "[1]");
    assert.match(a.notices.join(), /還沒存進去/);
    a.box.fail = false; a.save.write("[1,2]"); await wait();
    assert.equal(a.store.get(KEY), "[1,2]");
    assert.deepEqual(a.copies(), [BAD]);
});

test("等另存時整份被換掉（還原備份）：不蓋掉換進來的", async () => {
    const a = rig(BAD);
    a.save.write("[1]"); a.store.set(KEY, "[9]"); await wait();
    assert.equal(a.store.get(KEY), "[9]");
    assert.equal(a.save.read(), "[9]");
});
