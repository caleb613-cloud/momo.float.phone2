// 過敏的各種寫法都認得：模型漏寫時補回原句，換個說法已經寫了的不補成兩句
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { keepSafety, safetyItems } from "../../lib/core-safety";

const PEOPLE = ["小滿", "阿澈"];
const keep = (line: string, written = "兩人交往中。", memories = [line]) => keepSafety(written, `兩人交往中。${line}。`, memories, PEOPLE);
const added = (line: string) => `兩人交往中。\n${line}。`;

const LINES: Array<[line: string, items: string[]]> = [
    ["小滿海鮮過敏", ["海鮮"]], ["小滿有花生過敏", ["花生"]], ["小滿有嚴重的海鮮過敏", ["海鮮"]], ["小滿花粉過敏", ["花粉"]],
    ["小滿是過敏體質", ["過敏體質"]], ["小滿有過敏性鼻炎", ["過敏性鼻炎"]], ["小滿吃花生會喉嚨腫", ["花生"]],
];
test("Even 的七句：都認得、漏寫都補回原句；記的名稱不帶人名和「有、嚴重的」", () => {
    for (const [line, items] of LINES) {
        assert.deepEqual(safetyItems(line, PEOPLE), items, line);
        assert.equal(keep(line), added(line), line);
    }
});
test("常見的變化：副詞、代名詞、兩樣東西、沒聽過的東西、症狀寫法", () => {
    for (const [line, items] of [
        ["小滿從小就有很嚴重的花生過敏", ["花生"]], ["她海鮮過敏", ["海鮮"]], ["小滿對花生有嚴重的過敏", ["花生"]], ["小滿對嚴重的塵蟎過敏", ["塵蟎"]],
        ["小滿花生和海鮮過敏", ["花生", "海鮮"]], ["小滿對花生過敏也有花粉過敏", ["花生", "花粉"]], ["小滿有奇亞籽過敏", ["奇亞籽"]], ["小滿奇亞籽嚴重過敏", ["奇亞籽"]],
        ["小滿吃芒果嘴唇會腫", ["芒果"]], ["小滿喝牛奶會起疹子", ["牛奶"]], ["小滿吃到蝦就會喘不過氣", ["蝦"]], ["小滿不能吃海鮮因為會過敏", ["海鮮"]], ["小滿吃泡麵隔天會臉腫", ["泡麵"]], ["小滿鼻子過敏", ["過敏性鼻炎"]], ["小滿容易過敏", ["過敏體質"]], ["小滿花粉過敏這陣子很嚴重", ["花粉"]],
    ] as Array<[string, string[]]>) {
        assert.deepEqual(safetyItems(line, PEOPLE), items, line);
        assert.equal(keep(line), added(line), line);
    }
});
test("換個說法已經寫了：不補成兩句", () => {
    const same = [
        ["小滿海鮮過敏", "小滿對海鮮過敏", "小滿有嚴重的海鮮過敏", "小滿不能吃海鮮", "小滿吃海鮮會喉嚨腫", "小滿吃到海鮮會過敏"],
        ["小滿有花生過敏", "小滿吃花生會喉嚨腫", "小滿對花生過敏"], ["小滿花粉過敏", "小滿對花粉過敏", "小滿有花粉過敏"],
        ["小滿是過敏體質", "小滿容易過敏", "小滿體質容易過敏"], ["小滿有過敏性鼻炎", "小滿鼻子過敏"],
    ];
    for (const group of same) for (const line of group) for (const other of group) {
        const written = `兩人交往中，${other}。`;
        assert.equal(keep(line, written), written, `${line} ← ${other}`);
        // 長期記憶裡是另一種說法，也算有根據
        assert.equal(keep(line, "兩人交往中。", [other]), added(line), `${line}，根據 ${other}`);
    }
    // 上一版自己就寫了兩種說法：只補一次
    assert.equal(keepSafety("兩人交往中。", "小滿海鮮過敏。小滿吃海鮮會喉嚨腫。", ["小滿海鮮過敏"], PEOPLE), "兩人交往中。\n小滿海鮮過敏。");
});
test("寫了別種過敏不算寫過這一種", () => {
    assert.equal(keep("小滿海鮮過敏", "兩人交往中，小滿花生過敏。"), "兩人交往中，小滿花生過敏。\n小滿海鮮過敏。");
    assert.equal(keep("小滿有過敏性鼻炎", "兩人交往中，小滿花生過敏。"), "兩人交往中，小滿花生過敏。\n小滿有過敏性鼻炎。");
});
test("說沒有、已經好了的不補；別的過敏好了不影響這一種", () => {
    for (const line of ["小滿沒有海鮮過敏", "小滿過敏已經好了", "小滿海鮮過敏已經好了", "小滿不是過敏體質", "小滿沒有過敏性鼻炎", "小滿吃花生不會喉嚨腫", "小滿吃過敏藥", "小滿昨天過敏了", "小滿最近過敏又犯了", "小滿吃太快會喘"])
        assert.equal(keep(line), "兩人交往中。", line);
    for (const [line, later] of [["小滿海鮮過敏", "小滿沒有海鮮過敏"], ["小滿海鮮過敏", "小滿海鮮過敏已經好了"], ["小滿海鮮過敏", "小滿本來海鮮過敏，過敏已經好了"], ["小滿吃花生會喉嚨腫", "小滿現在吃花生不會喉嚨腫了"], ["小滿是過敏體質", "小滿不是過敏體質"], ["小滿有過敏性鼻炎", "小滿的過敏性鼻炎已經好了"]])
        assert.equal(keep(line, "兩人交往中。", [line, later]), "兩人交往中。", `${line} → ${later}`);
    for (const later of ["小滿過敏已經好了", "小滿說過敏已經好了", "小滿已經不會過敏了", "小滿花生過敏已經好了", "小滿今天沒有過敏"]) assert.equal(keep("小滿海鮮過敏", "兩人交往中。", ["小滿海鮮過敏", later]), added("小滿海鮮過敏"), later);
});
