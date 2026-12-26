// 小票、小劇場墊在深底上：沒寫底色的預設淺色字，自己鋪底色或整份 HTML 的照作者的。
import test from "node:test";
import assert from "node:assert/strict";
import { buildMixTicketDoc } from "../../lib/mixology/ticket-doc";

const LIGHT = "body{color:#f2f0f7}";

test("小票：沒寫底色的字預設淺色，寫了底色的不動", () => {
    assert.ok(buildMixTicketDoc("<div>{{RAW}}</div>", "好感度｜61").includes(LIGHT));
    assert.ok(buildMixTicketDoc("<div>{{RAW}}</div>", "好感度｜61").includes("好感度｜61</div>"));
    assert.ok(!buildMixTicketDoc('<div style="background:#fff">{{RAW}}</div>', "x").includes(LIGHT));
    assert.ok(!buildMixTicketDoc("<html><body>{{RAW}}</body></html>", "x").includes(LIGHT));
});
