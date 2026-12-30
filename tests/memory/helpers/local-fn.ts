// 取出沒有匯出的函式（多半在畫面檔裡）真的跑：依名字，或依「內容有這段字的箭頭函式」找（inner：包好幾層時取最裡面那個），或依開頭找一段運算式（畫面上的條件）；要用到的外面東西由 bindings 給。
import { readFileSync } from "node:fs";
import ts from "typescript";

export function localFn(file: string, find: string | { has: string; inner?: boolean } | { expr: string }, bindings: Record<string, unknown> = {}): (...args: any[]) => any {
    const root = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const hits: string[] = [];
    const walk = (node: ts.Node): void => {
        if (typeof find === "string") {
            if (ts.isFunctionDeclaration(node) && node.name?.text === find && node.body) hits.push(node.getText(root).replace(/^export\s+/, ""));
            if (ts.isVariableDeclaration(node) && node.name.getText(root) === find && node.initializer && ts.isArrowFunction(node.initializer)) hits.push(node.initializer.getText(root));
        } else if ("expr" in find) {
            if (ts.isExpression(node) && node.getText(root).startsWith(find.expr)) { hits.push(`() => (${node.getText(root)})`); return; }
        } else if (ts.isArrowFunction(node) && node.getText(root).includes(find.has)) hits.push(node.getText(root));
        ts.forEachChild(node, walk);
    };
    walk(root);
    if (typeof find === "object" && "has" in find && find.inner) hits.splice(0, hits.length, ...hits.sort((a, b) => a.length - b.length).slice(0, 1));
    if (hits.length !== 1) throw new Error(`${file} 找到 ${hits.length} 處 ${JSON.stringify(find)}`);
    const js = ts.transpileModule(`const fn = (${hits[0]});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    return Function(...Object.keys(bindings), `"use strict";${js}\nreturn fn;`)(...Object.values(bindings));
}
