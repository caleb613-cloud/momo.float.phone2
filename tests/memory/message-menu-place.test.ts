// 長按選單的位置：放得下就在泡泡上面，不然在下面，都不擋住泡泡
import test from "node:test";
import assert from "node:assert/strict";
import { messageMenuGrid, placeMessageMenu } from "../../components/chat/message-menu";

const area = { top: 100, bottom: 700 };

test("上面放得下就放上面，放不下才放下面，都不蓋到泡泡", () => {
    for (let top = 100; top <= 640; top += 20) {
        const bubble = { top, bottom: top + 40 };
        const { top: at, side } = placeMessageMenu(bubble, 138, area);
        assert.ok(at >= area.top && at + 138 <= area.bottom, `超出畫面 ${top}`);
        assert.ok(side === "above" ? at + 138 < bubble.top : at > bubble.bottom, `蓋到泡泡 ${top}`);
    }
    assert.equal(placeMessageMenu({ top: 400, bottom: 440 }, 138, area).side, "above");
    assert.equal(placeMessageMenu({ top: 120, bottom: 160 }, 138, area).side, "below");
});

test("九格上五下四，十格上五下五，七、八格維持一排四格；放不下或字放大時九格一排三格、十格一排四格，不超出畫面", () => {
    assert.equal(messageMenuGrid(9, 402).columns, 5);
    assert.equal(messageMenuGrid(10, 402).columns, 5);
    assert.equal(messageMenuGrid(10, 375).columns, 5);
    for (const count of [7, 8, 11]) assert.deepEqual(messageMenuGrid(count, 402), { columns: 4, cell: 74 });
    assert.equal(messageMenuGrid(9, 360).columns, 3);
    assert.equal(messageMenuGrid(9, 402, 1.3).columns, 3);
    assert.equal(messageMenuGrid(2, 402).columns, 2);
    for (const width of [320, 360, 402, 430]) for (const scale of [1, 1.15, 1.3]) for (let count = 1; count <= 12; count += 1) {
        const { columns, cell } = messageMenuGrid(count, width, scale);
        assert.ok(columns * cell + 14 <= width - 24 + 0.01, `${count} 格 ${width} 寬 ${scale} 倍`);
    }
});

test("泡泡比畫面還長時，選單留在畫面裡、靠空間多的那邊", () => {
    assert.deepEqual(placeMessageMenu({ top: 110, bottom: 900 }, 200, area), { top: 100, side: "above" });
    assert.deepEqual(placeMessageMenu({ top: -300, bottom: 690 }, 200, area), { top: 500, side: "below" });
});
