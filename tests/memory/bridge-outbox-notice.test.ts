// 現實橋等 iPhone 來拿的清單：快滿、擠掉最舊的各說一次，拿走後重新算；存進去的內容照舊
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { localFn } from "./helpers/local-fn";

test("待取清單：45 件說快滿、第 51 件說丟掉最舊的，各只說一次；清掉後重新算", () => {
    const said: string[] = [];
    const notice = localFn("lib/reality-bridge/storage.ts", "noticeOutboxFull", {
        OUTBOX_LIMIT: 50, OUTBOX_NEAR: 45, outboxTold: 0, CustomEvent: class { constructor(public type: string, public init: { detail: string }) {} },
        window: { dispatchEvent: (event: { type: string; init: { detail: string } }) => { assert.equal(event.type, "global-notice"); said.push(event.init.detail); } },
    }) as (count: number, dropped: number) => void;
    notice(44, 0); assert.equal(said.length, 0);
    notice(45, 0); notice(46, 0); assert.equal(said.length, 1); assert.match(said[0], /有 45 件了，滿 50 件會丟掉最舊的/);
    notice(50, 1); notice(50, 1); assert.equal(said.length, 2); assert.match(said[1], /最舊的已經丟掉/);
    notice(1, 0); notice(45, 0); assert.equal(said.length, 3);
});
