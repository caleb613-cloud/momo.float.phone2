// 整理到一半關掉、下次補進度：舊紀錄用 +08:00 寫、進度存成 Z，也接得起來
import { newChar, put } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { getLastSummarizedTimestamp, setLastSummarizedTimestamp } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { kvSet } from "../../lib/kv-db";

const A = "2026-12-01T10:00:00.000+08:00", B = "2026-12-02T10:00:00.000+08:00", C = "2026-12-03T10:00:00.000+08:00";

test("補進度：不同時區的寫法是同一刻就接得上，一路補到最後", async () => {
    for (const old of [false, true]) {
        const { id } = newChar();
        setLastSummarizedTimestamp(id, A);
        if (old) kvSet(`ai_phone_mem_last_sum_${id}`, A);
        await put(id, `${id}-1`, "阿澈買了傘", { metadata: { summaryFrom: A, summaryThrough: B } });
        await put(id, `${id}-2`, "阿澈搬家了", { metadata: { summaryFrom: B, summaryThrough: C } });
        await runSummarizationPipeline(id, "阿澈");
        assert.equal(Date.parse(getLastSummarizedTimestamp(id)!), Date.parse(C), old ? "進度也是舊寫法" : "進度是 Z");
    }
});
