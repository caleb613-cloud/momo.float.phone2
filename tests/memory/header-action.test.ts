// 設定各頁右上角最多一顆：一件事直接做，兩件以上收進選單
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mountFile } from "./helpers/mount-file";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const setup = (labels: string[]) => {
    const did: string[] = [], on: Record<string, Any> = {};
    const window = { addEventListener: (name: string, fn: Any) => { on[name] = fn; }, removeEventListener: (name: string) => { delete on[name]; } };
    const ui = mountFile("components/ui/header-action.tsx", "HeaderAction", {}, { window });
    const props = { label: "新增或匯入", items: labels.map(label => ({ label, icon: "svg", onSelect: () => did.push(label) })) };
    return { did, on, draw: () => ui.render(props) as Any[] };
};
const buttons = (tree: Any[]) => tree.filter(el => el.type === "button");

test("只有一件事：按了就做，沒有選單", () => {
    const { did, on, draw } = setup(["新增身份"]);
    const [button, ...rest] = buttons(draw());
    assert.equal(rest.length, 0); assert.equal(button.props["aria-label"], "新增身份"); assert.equal(button.props["aria-haspopup"], undefined);
    button.props.onClick(); assert.deepEqual(did, ["新增身份"]); assert.equal(buttons(draw()).length, 1); assert.equal(on.click, undefined);
});

test("兩件以上：先開選單，選了才做，做完收起來", () => {
    const { did, draw } = setup(["新增世界書", "匯入世界書", "新增分組"]);
    buttons(draw())[0].props.onClick(); assert.deepEqual(did, []);
    draw(); const open = buttons(draw());
    assert.equal(open.length, 4); assert.equal(open[0].props["aria-expanded"], true);
    open[2].props.onClick(); assert.deepEqual(did, ["匯入世界書"]); assert.equal(buttons(draw()).length, 1);
});

test("點旁邊只關選單、不往後傳；程式去點檔案欄位那一下要放行；Esc 也能關", () => {
    const { on, draw } = setup(["新增", "匯入"]);
    buttons(draw())[0].props.onClick(); draw();
    let stopped = 0; const event = (isTrusted: boolean) => ({ isTrusted, target: {}, preventDefault() { stopped++; }, stopPropagation() { stopped++; } });
    on.click(event(false)); assert.equal(stopped, 0); assert.equal(buttons(draw()).length, 3);
    on.click(event(true)); assert.equal(stopped, 2); assert.equal(buttons(draw()).length, 1);
    buttons(draw())[0].props.onClick(); draw(); on.keydown({ key: "Escape" }); assert.equal(buttons(draw()).length, 1);
});

test("設定各頁的標題列都用同一顆，沒有自己排大按鈕", () => {
    for (const page of ["worldbook-manager", "preset-manager", "regex-manager", "api-settings", "voice-settings", "user-identity", "toolbox-settings"]) {
        const source = readFileSync(`components/settings/${page}.tsx`, "utf8");
        const actions = source.split("setSubpageRightAction(").slice(1).map(part => part.slice(0, 400)).filter(part => /^"[\w]+",\s*\(?\s*</.test(part));
        assert.equal(actions.length, 1, page); assert.match(actions[0], /^"[\w]+",\s*\(?\s*<HeaderAction /, page);
    }
});

test("設定各頁的標題都在標題列，不在頁面裡再放一個大標", () => {
    assert.doesNotMatch(readFileSync("components/phone-settings-app.tsx", "utf8"), /currentPage === "worldbook"[^;]*\? ""/);
    for (const page of ["worldbook-manager", "preset-manager", "regex-manager", "api-settings", "voice-settings", "user-identity", "image-generation-settings"]) assert.doesNotMatch(readFileSync(`components/settings/${page}.tsx`, "utf8"), /<h2 [^>]*ts-28/, page);
});
