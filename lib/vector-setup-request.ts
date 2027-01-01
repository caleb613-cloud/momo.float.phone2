// lib/vector-setup-request.ts — 新手清單的「設定向量記憶」：打開 API 設定，直接到向量那一區、表單打開。
import { mascotNavigate } from "./mascot-events";

export const VECTOR_SETUP_EVENT = "float-open-vector-setup";
let wanted = false;

export function openVectorSetup(): void {
    wanted = true;
    window.dispatchEvent(new CustomEvent(VECTOR_SETUP_EVENT));
    mascotNavigate("settings", "api");
}

/** 有人要直接到向量那一區嗎？只算一次。 */
export function takeVectorSetupRequest(): boolean {
    const had = wanted;
    wanted = false;
    return had;
}
