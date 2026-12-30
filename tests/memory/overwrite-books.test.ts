// 覆蓋角色卡：他勾著的同名舊書換成卡裡這本，舊書留著、別人的勾選不動；另存一份照舊
import test from "node:test";
import assert from "node:assert/strict";
import { planRestoreCharacterWorldBooks, type CardWorldBook } from "../../lib/character-worldbook-transfer";

import type { BindingConfig, WorldBookConfig } from "../../lib/settings-types";

const entries = (content: string) => [{ uid: 1, key: "霧港", content, comment: "", constant: true, position: 0, insertion_order: 1 }];
const book = (id: string, name: string, content: string) => ({ id, name, description: "", entries: entries(content), createdAt: 1, updatedAt: 1 }) as unknown as WorldBookConfig;
const card = (name: string, content: string, bind: CardWorldBook["bind"] = { defaults: true, apps: [] }): CardWorldBook => ({ name, entries: entries(content) as never, bind });
const bound = (id: string, defaults: string[], apps: Record<string, string[]> = {}) => ({ characterId: id, defaults: { worldBookIds: defaults }, appOverrides: Object.fromEntries(Object.entries(apps).map(([app, ids]) => [app, { worldBookIds: ids }])) });
const config = (...characterBindings: object[]) => ({ globalDefaults: { worldBookIds: ["old"] }, appDefaults: {}, characterBindings }) as unknown as BindingConfig;
let made = 0;
const make = (name: string) => book(`new${++made}`, name, "");
const run = (cards: CardWorldBook[], books: WorldBookConfig[], setup: BindingConfig, replaceOld = true) => { made = 0; return planRestoreCharacterWorldBooks("a", cards, books, setup, make, [], replaceOld); };
const mine = (plan: ReturnType<typeof run>, id = "a") => plan.config.characterBindings.find(b => b.characterId === id)!;

test("內容不同：舊的換下、新的在同一個位置；各 App 勾的也換；別人和全域不動、舊書內容不變", () => {
    const books = [book("old", "霧港", "舊"), book("own", "她自己加的", "x")];
    const setup = config(bound("a", ["old", "own"], { chat: ["own", "old"] }), bound("b", ["old"]));
    const plan = run([card("霧港", "新")], books, setup);
    assert.deepEqual(mine(plan).defaults.worldBookIds, ["new1", "own"]);
    assert.deepEqual(mine(plan).appOverrides!.chat!.worldBookIds, ["own", "new1"]);
    assert.deepEqual(plan.result.replaced, ["old"]);
    assert.deepEqual(mine(plan, "b").defaults.worldBookIds, ["old"]); assert.deepEqual(plan.config.globalDefaults.worldBookIds, ["old"]);
    assert.deepEqual(plan.books.find(b => b.id === "old"), books[0]);
    assert.deepEqual(setup.characterBindings[0].defaults.worldBookIds, ["old", "own"], "傳進來的不改");
});

test("以前覆蓋過、新舊兩本都勾著：再覆蓋一次就只剩新的，不再多建", () => {
    const plan = run([card("霧港", "新")], [book("two", "霧港（2）", "新"), book("old", "霧港", "舊")], config(bound("a", ["old", "two"])));
    assert.deepEqual(mine(plan).defaults.worldBookIds, ["two"]);
    assert.deepEqual([plan.result.created, plan.result.reused, plan.result.replaced], [0, 1, ["old"]]);
});

test("再出第三版：（2）也算舊的；卡裡自己有「（2）」的是另一本，不換掉", () => {
    const old = [book("one", "霧港", "一"), book("two", "霧港（2）", "二")];
    assert.deepEqual(mine(run([card("霧港", "三")], old, config(bound("a", ["one", "two"])))).defaults.worldBookIds, ["new1"]);
    const both = run([card("霧港", "三"), card("霧港（2）", "二")], old, config(bound("a", ["one", "two"])));
    assert.deepEqual(mine(both).defaults.worldBookIds, ["new1", "two"]); assert.deepEqual(both.result.replaced, ["one"]);
});

test("內容一樣、卡上沒有的書、另存一份：都照舊", () => {
    const books = [book("old", "霧港", "舊"), book("own", "別的書", "x")];
    const same = run([card("霧港", "舊")], books, config(bound("a", ["old", "own"])));
    assert.deepEqual(mine(same).defaults.worldBookIds, ["old", "own"]); assert.deepEqual(same.result.replaced, []);
    const copy = run([card("霧港", "新")], books, config(bound("a", ["old"])), false);
    assert.deepEqual(mine(copy).defaults.worldBookIds, ["old", "new1"]); assert.deepEqual(copy.result.replaced, []);
});
