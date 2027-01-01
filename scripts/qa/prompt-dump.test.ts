// 把各模式真正會送出的整包提示詞存成一份 JSON，改提示詞前後各跑一次來比（假角色、假資料、假模型，不連網）。
// OUT=檔案 npx tsx --test scripts/qa/prompt-dump.test.ts
import { buildAllPacks } from "../../tests/memory/helpers/all-packs";
import test from "node:test";
import { writeFileSync } from "node:fs";

test("存下每個模式的整包", async () => { writeFileSync(process.env.OUT!, JSON.stringify(await buildAllPacks(), null, 1)); });
