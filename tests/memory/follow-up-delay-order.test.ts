import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { loadFollowUpConfig, saveFollowUpConfig, getDefaultFollowUpConfig } from "../../lib/settings-storage";

test("追發：最短等待存得比最長還久時，讀回來要排回正確順序", () => {
    saveFollowUpConfig({ ...getDefaultFollowUpConfig(), anxietyMinDelay: 300, anxietyMaxDelay: 60 });
    const config = loadFollowUpConfig();
    assert.equal(config.anxietyMinDelay, 60);
    assert.equal(config.anxietyMaxDelay, 300);
});
