// 工具箱管理預設關：沒按過開關的一起關掉，自己開過的不動；其他能力照舊
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as caps from "../../lib/internal-capability-storage";
import { kvSet } from "../../lib/kv-db";

const KEY = "ai_phone_internal_capabilities_v1", ID = caps.TOOLBOX_MANAGEMENT_CAPABILITY_ID, DATA = caps.LOCAL_DATA_LIBRARY_CAPABILITY_ID;
const store = (updatedAt: number, enabled = true) => kvSet(KEY, JSON.stringify([ID, DATA].map(id => ({ id, name: "舊", description: "舊", enabled, mode: "auto", createdAt: 0, updatedAt }))));
const on = (id: string) => caps.getInternalCapability(id)!.enabled;
const sent = () => caps.getEnabledInternalCapabilities("chat").some(item => item.id === ID);

test("新的手機預設關；本地資料庫照舊開", () => { kvSet(KEY, "[]"); assert.equal(on(ID), false); assert.equal(sent(), false); assert.equal(on(DATA), true); });

test("以前存著預設開、沒按過的：關掉，本地資料庫不動；還原舊備份也一樣", () => {
    for (let i = 0; i < 2; i++) { store(0); assert.equal(on(ID), false); assert.equal(sent(), false); assert.equal(on(DATA), true); }
});

test("自己開過、關過的照她的；關掉之後再打開會留著", () => {
    store(1700000000000); assert.equal(on(ID), true); assert.equal(sent(), true);
    store(1700000000000, false); assert.equal(on(ID), false);
    store(0); caps.saveInternalCapabilities(caps.loadInternalCapabilities().map(item => item.id === ID ? { ...item, enabled: true, updatedAt: Date.now() } : item));
    assert.equal(on(ID), true); assert.equal(on(ID), true);
});
