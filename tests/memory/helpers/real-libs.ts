// 給 mountFile 用：把畫面檔用到的 @/lib 都換成真的，只有指定的那幾個用替身。畫面零件照舊用空的，除非自己給。
import { readFileSync } from "node:fs";

type Node = { type: unknown; props: Record<string, any> };
export async function realLibs(file: string, stand: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    // 用到 React 的那幾支換成同樣意思的簡單版
    const drafts = new Map<string, unknown>(), runs = await import("../../../lib/generation-runs");
    const out: Record<string, unknown> = {
        "@/lib/use-page-draft": { usePageDraft: (key: string, empty: unknown) => [drafts.get(key) ?? empty, (next: any) => { drafts.set(key, typeof next === "function" ? next(drafts.get(key) ?? empty) : next); }] },
        "@/lib/use-generation-running": { useGenerationRunning: (key: string) => runs.isGenerationRunning(key), useGenerationFailure() {} },
    };
    for (const [, id] of readFileSync(file, "utf8").matchAll(/from "(@\/lib\/[^"]+)"/g)) if (!(id in stand) && !(id in out)) out[id] = await import(`../../../${id.slice(2)}`);
    return { ...out, ...stand };
}
/** 夠用的 window／document */
export const fakePage = (over: object = {}) => Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 844, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame() {}, confirm: () => true, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: globalThis.localStorage, hidden: false, activeElement: null, querySelector: () => null, querySelectorAll: () => [], ...over });
/** 等畫面裡的小停頓（逐字、下一格）都過去 */
export const settle = (ms = 120) => new Promise<void>(resolve => setTimeout(resolve, ms));
/** 這塊畫面上的字 */
export const words = (node: unknown): string => Array.isArray(node) ? node.map(words).join("") : typeof node === "string" || typeof node === "number" ? String(node)
    : node && typeof node === "object" && "props" in node ? (typeof (node as Node).props.text === "string" ? (node as Node).props.text : "") + words((node as Node).props.children) : "";
/** 失敗說明用的共用零件：看得到字、按得到鈕 */
export const RETRY_PARTS = { "@/components/ui/regenerate-button": { RegenerateButton: "Regenerate" }, "@/components/ui/error-text": { ErrorText: "ErrorText" } };
/** 畫面上的「重新生成」們 */
export const againOf = (nodes: Node[]) => nodes.filter(node => node.type === "Regenerate").map(node => node.props);
