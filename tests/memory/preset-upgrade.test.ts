// 內建預設升版：條目換新，使用者調過的溫度這些照留；按重置才全部回出廠
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_PRESET_VERSION, createBuiltinPreset } from "../../lib/builtin-preset";
import { loadPresets, resetBuiltinPreset, savePresets } from "../../lib/settings-storage";

const TUNED = { temperature: 1, top_p: 0.9, top_k: 40, top_a: 0.1, min_p: 0.05, frequency_penalty: 0.3, presence_penalty: 0.2, repetition_penalty: 1.1, openai_max_tokens: 4096, enabled_generation_parameters: ["temperature", "top_p"] };
const builtin = () => loadPresets().find(preset => preset.builtIn)!;
const pick = (preset: object) => Object.fromEntries(Object.keys(TUNED).map(key => [key, (preset as Record<string, unknown>)[key]]));

test("升版後自己調的參數還在，條目換成新版", () => {
    const old = createBuiltinPreset();
    savePresets([{ ...old, ...TUNED, builtInVersion: BUILTIN_PRESET_VERSION - 1, prompts: old.prompts.map((prompt, i) => i ? prompt : { ...prompt, content: "舊版內容" }) } as never]);
    assert.deepEqual(pick(builtin()), TUNED);
    assert.equal(builtin().builtInVersion, BUILTIN_PRESET_VERSION);
    assert.ok(!builtin().prompts.some(prompt => prompt.content === "舊版內容"));
    resetBuiltinPreset();
    assert.deepEqual(pick(builtin()), pick(createBuiltinPreset()), "重置照舊回出廠");
});

test("舊資料沒有的、壞掉的參數用出廠值", () => {
    const { top_k: _k, ...old } = createBuiltinPreset();
    savePresets([{ ...old, temperature: "熱", builtInVersion: 1 } as never]);
    assert.equal(builtin().temperature, createBuiltinPreset().temperature); assert.equal(builtin().top_k, createBuiltinPreset().top_k);
    assert.equal(builtin().enabled_generation_parameters, undefined);
});
