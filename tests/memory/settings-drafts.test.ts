import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { commitDraft, patchById } from "../../lib/settings-drafts";
import { describeDeleteImpact } from "../../lib/settings-delete-notice";
import type { ApiConfig, BindingConfig, VoiceApiConfig } from "../../lib/settings-types";
import { ensureGlobalBindingDefaults, loadApiConfigs, loadBindingConfig, removeApiConfigReferences, saveApiConfigs, saveBindingConfig, saveUserIdentities, saveVoiceConfigs } from "../../lib/settings-storage";

const api = (id: string, name: string, apiKey = "test-key"): ApiConfig => ({
    id, name, provider: "OpenAI", apiKey, defaultModel: "model-a", enableImageRecognition: false, enableImageGeneration: false,
});
const bind = (config: Partial<BindingConfig>) => saveBindingConfig({ globalDefaults: {}, characterBindings: [], ...config });

test("打勾才寫回：只換自己這一筆，別處剛改的留著；新增照指定位置", () => {
    const latest = [{ id: "a", v: 1 }, { id: "b", v: 9 }];
    assert.deepEqual(commitDraft(latest, { id: "a", v: 2 }), [{ id: "a", v: 2 }, { id: "b", v: 9 }]);
    assert.deepEqual(commitDraft(latest, { id: "c", v: 3 }).map(item => item.id), ["a", "b", "c"]);
    assert.deepEqual(commitDraft(latest, { id: "c", v: 3 }, "start").map(item => item.id), ["c", "a", "b"]);
    assert.deepEqual(latest, [{ id: "a", v: 1 }, { id: "b", v: 9 }]);
});

test("同步完只動音色欄：等待中改的名稱和 Key 不會被蓋回", () => {
    const latest = [{ id: "v", name: "剛改的名字", apiKey: "剛貼的", voices: [] as string[] }];
    assert.deepEqual(patchById(latest, "v", { voices: ["新音色"] }), [{ id: "v", name: "剛改的名字", apiKey: "剛貼的", voices: ["新音色"] }]);
    assert.deepEqual(patchById(latest, "不在了", { voices: ["x"] }), latest);
});

test("刪 API 前說會改用哪一組，而且真的改用那一組", () => {
    saveApiConfigs([api("a", "第一組"), api("blank", "沒填", ""), api("b", "第二組")]);
    bind({ globalDefaults: { apiConfigId: "a" }, embeddingApiConfigId: "b" });
    assert.match(describeDeleteImpact("api", "a"), /改用「第二組」/);
    assert.match(describeDeleteImpact("api", "b"), /記憶搜尋/);
    assert.equal(describeDeleteImpact("api", "blank"), "");
    saveApiConfigs(loadApiConfigs().filter(item => item.id !== "a"));
    removeApiConfigReferences("a");
    ensureGlobalBindingDefaults();
    assert.equal(loadBindingConfig().globalDefaults.apiConfigId, "b");
});

test("刪身份：正在用才提示；沒選過身份時，清單第一個就是正在用的", () => {
    const person = (id: string, name: string) => ({ id, name, bio: "", gender: "保密", age: "", occupation: "", customSettings: "" });
    saveUserIdentities([person("i1", "甲"), person("i2", "乙")]);
    bind({ globalDefaults: { userIdentityId: "i2" } });
    assert.match(describeDeleteImpact("identity", "i2"), /改用「甲」/);
    assert.equal(describeDeleteImpact("identity", "i1"), "");
    bind({});
    assert.match(describeDeleteImpact("identity", "i1"), /改用「乙」/);
});

test("刪語音：角色或 App 單獨選的也算正在用", () => {
    saveVoiceConfigs([{ id: "v1", provider: "Minimax", apiKey: "", defaultVoice: "", enableSTT: true, enableTTS: true } as VoiceApiConfig]);
    bind({ characterBindings: [{ characterId: "c", defaults: {}, appOverrides: { chat: { voiceConfigId: "v1" } } }] });
    assert.match(describeDeleteImpact("voice", "v1"), /正在用/);
    assert.equal(describeDeleteImpact("voice", "v2"), "");
});
