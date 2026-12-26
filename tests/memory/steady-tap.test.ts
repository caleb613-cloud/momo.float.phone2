// 打字時按底部的按鈕：按下不搶焦點（不然整列往上跳、第一下按空），按到了才收鍵盤。
import test from "node:test";
import assert from "node:assert/strict";
import { steadyTap } from "../../lib/steady-tap";

class FakeElement {
    blurred = 0;
    constructor(private kind: "button" | "textarea") {}
    closest(selector: string) { return selector === this.kind ? this : null; }
    matches(selector: string) { return selector.split(", ").includes(this.kind); }
    contains() { return true; }
    blur() { this.blurred += 1; }
}

test("按鈕按下不搶焦點、按到才收鍵盤；點輸入框照常", () => {
    const g = globalThis as unknown as { document: unknown; HTMLElement: unknown };
    const before = { document: g.document, HTMLElement: g.HTMLElement };
    const field = new FakeElement("textarea");
    g.document = { activeElement: field };
    g.HTMLElement = FakeElement;
    try {
        let prevented = 0;
        const event = (target: FakeElement) => ({ target, currentTarget: new FakeElement("textarea"), preventDefault: () => { prevented += 1; } }) as never;
        steadyTap.onMouseDown(event(field));
        steadyTap.onClick(event(field));
        assert.deepEqual([prevented, field.blurred], [0, 0]);
        steadyTap.onMouseDown(event(new FakeElement("button")));
        assert.deepEqual([prevented, field.blurred], [1, 0]);
        steadyTap.onClick(event(new FakeElement("button")));
        assert.deepEqual([prevented, field.blurred], [1, 1]);
    } finally {
        g.document = before.document;
        g.HTMLElement = before.HTMLElement;
    }
});
