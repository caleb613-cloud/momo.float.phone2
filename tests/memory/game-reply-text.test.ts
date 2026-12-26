// 小遊戲：模型多包一層、少欄位、寫到一半時，畫面上不能出現代碼，寫出來的話也不能丟
import test from "node:test";
import assert from "node:assert/strict";
import { DOUDIZHU_GAME_HTML, TRUTH_OR_DARE_GAME_HTML } from "../../lib/game-builtin-html";

function pick(html: string, from: string, name: string): (raw: unknown) => unknown {
    const start = html.indexOf(from);
    const rest = html.slice(start);
    const end = /\n *(?:async function|\/\* =====)/.exec(rest)!.index;
    return new Function(`${rest.slice(0, end)}\nreturn ${name};`)();
}
const readPlay = pick(DOUDIZHU_GAME_HTML, "/* 角色說的話只留文字", "readPlay") as (raw: unknown) => { choice: unknown; say: string };

for (const [title, html] of [["鬥地主", DOUDIZHU_GAME_HTML], ["真心話大冒險", TRUTH_OR_DARE_GAME_HTML]] as const) {
    test(`${title}：角色的話只留文字`, () => {
        const line = pick(html, "/* 角色說的話只留文字", "plainLine");
        assert.equal(line("（摸耳朵）嗯，傳給小禾。"), "（摸耳朵）嗯，傳給小禾。");
        assert.equal(line("```\n下次讓你先出。\n```"), "下次讓你先出。");
        assert.equal(line("```text 下次讓你先出。```"), "下次讓你先出。");
        assert.equal(line('```json\n{"content":"他說「好」\\n走吧"}\n```'), "他說「好」\n走吧");
        assert.equal(line('{"mood":"壞","say":"再來一局'), "再來一局");
        assert.equal(line("<think>先想想</think><b>好</b>啊"), "好啊");
        assert.equal(line("<think>想到一半"), "");
        assert.equal(line(undefined), "");
        assert.equal(line("3 < 5，我贏了"), "3 < 5，我贏了");
    });
}

test("鬥地主：出牌包了一層或寫到一半，編號和話都還在", () => {
    assert.deepEqual(readPlay('{"choice": 4, "say": "先收下了。"}'), { choice: 4, say: "先收下了。" });
    assert.deepEqual(readPlay('```json\n{"choice": "2", "say": "先收下了。"}\n```'), { choice: 2, say: "先收下了。" });
    assert.deepEqual(readPlay('{"choice": 4, "say": "先收'), { choice: 4, say: "先收" });
    assert.deepEqual(readPlay('{"choice": 0}'), { choice: 0, say: "" });
    assert.equal(readPlay('{"say": "過"}').say, "過");
    assert.equal(readPlay("我不想玩").choice, null);
    assert.equal(readPlay('{"choice":1,"say":"<img src=x>墊一張"}').say, "墊一張");
});
