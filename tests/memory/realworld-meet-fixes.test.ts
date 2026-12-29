// 現實世界「能不能見面」：平行、架空下「沒選／選可以／選不能」，設定頁、私聊、群聊要講同一件事。
import "./helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { defaultRealWorldCharacter, loadRealWorldSettings, normalizeRealWorldSettings, saveRealWorldSettings, WORLD_VIEWS, type MeetMode, type WorldView } from "../../lib/real-world/types";
import * as types from "../../lib/real-world/types";
import * as relationship from "../../lib/real-world/relationship";
import { buildRealWorldGroupBlock, buildRealWorldPromptBlock } from "../../lib/real-world/prompt";
import { mountFile } from "./helpers/mount-file";

const configure = (worldView: WorldView, meetMode: MeetMode) =>
    saveRealWorldSettings(normalizeRealWorldSettings({ characters: { a: { worldView, meetMode } } }));
const privateText = () => buildRealWorldPromptBlock({ characterId: "a", characterName: "小禾", userName: "小滿" });
const groupText = (offline = false) => buildRealWorldGroupBlock([{ id: "a", name: "小禾" }], "小滿", { offline });

const CANNOT = /無法真的見面|不能實際見面/;
const CAN = /可以實際見面/;
const PHONE_ONLY = /只靠手機/;

/** 設定頁：打開那個角色，回傳「能不能見面」的提示字和按下去的選項 */
function settingsPage(): { hint: string; pressed: string[] } {
    const file = fileURLToPath(new URL("../../components/real-world/real-world-app.tsx", import.meta.url));
    const fields = mountFile("components/real-world/world-view-fields.tsx", "MeetFields", { "@/lib/real-world/relationship": relationship, "@/lib/real-world/types": types });
    const page = mountFile(file, "RealWorldApp", {
        "@/lib/real-world/relationship": relationship,
        "@/lib/real-world/types": types,
        "@/lib/character-storage": { loadCharacters: () => [{ id: "a", name: "小禾" }], saveCharacters: () => {} },
        "@/lib/character-view": { hasCustomOrder: () => false, orderCharacters: (list: unknown[]) => list },
        "@/lib/chat-storage": { loadChatAppSettings: () => ({}) },
        "@/lib/character-deeplink": { consumeCharacterDeepLink: () => "a" },
        "@/lib/chat-info-return": { takeChatInfoOrigin: () => null, returnToChatInfo: () => {} },
        "./world-view-fields": fields.out,
        "./weather-page": { myWeather: () => ({ short: "", line: "", problem: "" }), WeatherPage: () => null },
        "./where-pages": { useHereText: () => "" },
        "@/lib/ui-accent-colors": { BINDING_ACCENTS: { memory: "" } },
    }, { window: { addEventListener: () => {}, removeEventListener: () => {}, setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {} }, document: { addEventListener: () => {}, removeEventListener: () => {} } });
    page.render({ onClose: () => {} });
    const nodes = page.render({ onClose: () => {} }).flatMap(node => node.type === fields.out.MeetFields ? fields.render(node.props) : [node]);
    const text = (node: any): string => Array.isArray(node) ? node.map(text).join("") : typeof node === "string" ? node : node?.props ? text(node.props.children) : "";
    const labels = relationship.MEET_OPTIONS.map(o => o.label);
    page.leave();
    return {
        hint: nodes.filter(n => n.type === "p" && text(n).startsWith("還沒選")).map(text).join(""),
        pressed: nodes.filter(n => n.type === "button" && n.props["aria-pressed"] === true)
            .map(n => labels.find(label => text(n).startsWith(label)) ?? "").filter(Boolean),
    };
}

for (const view of ["parallel", "aware_fiction"] as const) {
    const name = WORLD_VIEWS.find(v => v.id === view)!.label;

    test(`${name}・沒選：設定頁寫不能見面`, () => {
        configure(view, "");
        const { hint, pressed } = settingsPage();
        assert.equal(hint, "還沒選：目前當作不能見面，請選一個");
        assert.deepEqual(pressed, []);
    });
    test(`${name}・沒選：私聊是不能見面`, () => {
        configure(view, "");
        assert.match(privateText(), CANNOT);
        assert.doesNotMatch(privateText(), CAN);
    });
    test(`${name}・沒選：群聊是不能見面`, () => {
        configure(view, "");
        assert.match(groupText(), CANNOT);
        assert.doesNotMatch(groupText(), CAN);
    });
    test(`${name}・沒選：群聊線下不多寫不能見面`, () => {
        configure(view, "");
        assert.doesNotMatch(groupText(true), CANNOT);
    });
    test(`${name}・選可以：設定頁按著可以見面`, () => {
        configure(view, "yes");
        assert.deepEqual(settingsPage(), { hint: "", pressed: ["可以見面"] });
    });
    test(`${name}・選可以：私聊是可以見面`, () => {
        configure(view, "yes");
        assert.match(privateText(), CAN);
        assert.doesNotMatch(privateText(), CANNOT);
    });
    test(`${name}・選可以：群聊是可以見面`, () => {
        configure(view, "yes");
        for (const offline of [false, true]) {
            assert.match(groupText(offline), CAN);
            assert.doesNotMatch(groupText(offline), CANNOT);
            assert.doesNotMatch(groupText(offline), PHONE_ONLY);
        }
    });
    test(`${name}・選不能：設定頁按著不能見面`, () => {
        configure(view, "no");
        assert.deepEqual(settingsPage(), { hint: "", pressed: ["不能見面"] });
    });
    test(`${name}・選不能：私聊是不能見面`, () => {
        configure(view, "no");
        assert.match(privateText(), CANNOT);
        assert.doesNotMatch(privateText(), CAN);
    });
    test(`${name}・選不能：群聊是不能見面`, () => {
        configure(view, "no");
        for (const offline of [false, true]) {
            assert.match(groupText(offline), CANNOT);
            assert.doesNotMatch(groupText(offline), CAN);
        }
    });
}

test("群聊：偶爾能見、特殊方式照她選的寫；同世界沒選不另外寫", () => {
    configure("parallel", "sometimes");
    assert.match(groupText(), /偶爾才能實際見面/);
    saveRealWorldSettings(normalizeRealWorldSettings({ characters: { a: { worldView: "aware_fiction", meetMode: "special", meetNote: "只能在夢裡見面" } } }));
    assert.match(groupText(), /只能用特殊的方式見面：只能在夢裡見面/);
    for (const view of ["default", "same", "same_far"] as const) {
        configure(view, "");
        assert.doesNotMatch(groupText(), /能不能見面/, view);
    }
    configure("same", "no");
    assert.match(groupText(), CANNOT);
});

test("沒選時線下與故事類用的預設仍是見得到面", () => {
    configure("parallel", "");
    assert.equal(relationship.getMeetMode("a").mode, "yes");
    assert.equal(loadRealWorldSettings().characters.a.meetMode, "");
    assert.equal(defaultRealWorldCharacter().meetMode, "");
});
