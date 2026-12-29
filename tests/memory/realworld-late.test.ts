// 定位權限被收回後，不再把先前的位置給角色；其他失敗照舊沿用十分鐘內的結果。座標都是假的
import "./helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as types from "../../lib/real-world/types";
import * as loc from "../../lib/real-world/location";
import "./helpers/fake-idb";

type Fail = (e: unknown) => void;
const pos = { coords: { latitude: 10, longitude: 20, accuracy: 10 } };
const gps = (state: string, code = 0) => Object.defineProperties(navigator, {
  permissions: { configurable: true, value: { query: async () => ({ state }) } },
  geolocation: { configurable: true, value: { getCurrentPosition: (ok: (p: unknown) => void, fail: Fail) => { if (code) fail({ code }); else ok(pos); } } },
});
const located = async () => {
  loc.resetLocationStateForTests(); gps("granted");
  types.saveRealWorldSettings(types.normalizeRealWorldSettings({ location: { enabled: true } }));
  globalThis.fetch = async () => Response.json({ city: "花蓮市", countryName: "台灣", locality: "" });
  assert.equal((await loc.locationForTurn("a"))?.kind, "place");
};

test("收回定位權限：聊天、天氣、設定頁都不再用先前的位置", async () => {
  for (const [state, code] of [["denied", 0], ["prompt", 1]] as const) {
    await located();
    gps(state, code);
    assert.equal(await loc.locationForTurn("a"), null, state);
    assert.equal(loc.getLocationResult()?.kind, "fail");
    assert.equal(loc.locatedWeatherCity(types.loadRealWorldSettings()), "");
    gps("granted");
    assert.equal((await loc.locationForTurn("a"))?.kind, "place", "重新允許就恢復");
  }
});

test("只是逾時或收不到訊號：照舊用十分鐘內的位置", async () => {
  for (const code of [2, 3]) {
    await located();
    gps("granted", code);
    assert.equal((await loc.locationForTurn("a"))?.kind, "place");
  }
});
