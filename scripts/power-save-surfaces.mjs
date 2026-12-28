// 產生 styles/power-save-surfaces.css：省電模式拿掉毛玻璃後，半透明的面改成同色、近不透明。
// 樣式檔加了新的毛玻璃再跑一次：node scripts/power-save-surfaces.mjs（沒跑也只是那一塊比較透，不會壞）
import fs from "node:fs";
import postcss from "postcss";

const SELF = "power-save";
const files = fs.readdirSync("styles").filter(f => f.endsWith(".css") && !f.startsWith(SELF)).map(f => `styles/${f}`);
const order = [...fs.readFileSync("app/globals.css", "utf8").matchAll(/@import "\.\.\/(styles\/[^"]+)"/g)].map(m => m[1]);
files.sort((a, b) => order.indexOf(a) - order.indexOf(b));

const SCRIM = /overlay|backdrop|veil|hush|layer|viewer|phone-wallpaper|^\.game-modal$/;
// 桌面的底板後面是不會捲的桌布，照原來的透明度就看得清楚；改成實色反而蓋掉桌布
const DESKTOP = /^\.(dock|icon-glyph-box|folder-glyph-box|widget-glass|wm-home-dock|splash-enter-button)\b/;
const roots = files.map(f => [f, postcss.parse(fs.readFileSync(f, "utf8"))]);

// 內容不是顏色的變數（漸層、圖、none）不能拿去換透明度
const notColour = new Set();
for (const [, root] of roots) root.walkDecls(/^--/, d => { if (/gradient|url\(|^\s*none/.test(d.value)) notColour.add(d.prop); });
const isColour = v => !/gradient|url\(|^(none|transparent|inherit|initial|unset)/.test(v) && !/!important/.test(v)
  && (v.match(/--[\w-]+/g) ?? []).every(name => !notColour.has(name)) && /^(rgba?|hsla?|color-mix|var|#)/.test(v);

const splitSelector = s => postcss.list.comma(s);
/** 選擇器最後那一段認得出的 class：深淺色、不同 App 改同一塊面時，靠它認出是同一塊 */
const subjects = s => {
  const pseudo = /::(before|after)$/.exec(s)?.[0] ?? "";
  let depth = 0, from = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(" || s[i] === "[") depth++;
    else if (s[i] === ")" || s[i] === "]") depth--;
    else if (!depth && /[\s>+~]/.test(s[i])) from = i + 1;
  }
  const last = s.slice(from).replace(/::(before|after)$/, "");
  const own = last.replace(/:(?:where|is|not|has)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, "").match(/\.[\w-]+/g);
  if (own) return [own.pop() + pseudo];
  const inner = /^:(?:is|where)\((.*)\)/.exec(last)?.[1];
  return inner ? splitSelector(inner).flatMap(part => subjects(part.trim())).map(name => name + pseudo) : [];
};
const fullSelector = rule => {
  let sel = rule.selectors, up = rule.parent;
  while (up && up.type !== "root") {
    if (up.type === "rule") sel = up.selectors.flatMap(p => sel.map(s => s.includes("&") ? s.replaceAll("&", `:is(${p})`) : `${p} ${s}`));
    up = up.parent;
  }
  return sel;
};

const glass = new Set();
for (const [, root] of roots) root.walkRules(rule => {
  if (!rule.nodes.some(d => d.prop === "backdrop-filter" && !/^none/.test(d.value))) return;
  for (const s of fullSelector(rule)) for (const name of subjects(s)) if (!SCRIM.test(name) && !DESKTOP.test(name)) glass.add(name);
});

/** 樣式檔裡本來就替「不支援模糊」的瀏覽器配好實底的，直接拿那一組顏色來用 */
const noBlur = rule => { for (let up = rule.parent; up; up = up.parent) if (up.type === "atrule" && up.name === "supports" && /^not .*backdrop-filter/.test(up.params)) return true; return false; };
const mark = list => list.map(s => s.replace(/(::[\w-]+)?$/, ":where([data-power-save] *)$1")).join(",\n");

const out = [];
for (const [file, root] of roots) {
  const block = [], fallback = [];
  root.walkRules(rule => {
    if (/keyframes/.test(rule.parent?.name ?? "")) return;
    if (noBlur(rule)) {
      const body = rule.nodes.filter(d => d.type === "decl").map(d => `  ${d.prop}: ${d.value}${d.important ? " !important" : ""};`).join("\n");
      if (body) fallback.push(`${mark(fullSelector(rule))} {\n${body}\n}`);
      return;
    }
    const bg = rule.nodes.filter(d => d.type === "decl" && /^background(-color)?$/.test(d.prop)).pop();
    if (!bg || !isColour(bg.value.trim())) return;
    const hits = fullSelector(rule).filter(s => { const names = subjects(s); return names.length && names.every(name => glass.has(name)); });
    if (!hits.length) return;
    let css = `${mark(hits)} {\n  background-color: rgb(from ${bg.value.replace(/\s+/g, " ").trim()} r g b / max(alpha, min(0.975, (alpha - 0.3) * 1000)))${bg.important ? " !important" : ""};\n}`;
    for (let up = rule.parent; up && up.type !== "root"; up = up.parent)
      if (up.type === "atrule") css = `@${up.name} ${up.params} {\n${css}\n}`;
    block.push(css);
  });
  block.push(...fallback);
  if (block.length) out.push(`/* ${file} */\n${block.join("\n")}`);
}
fs.writeFileSync("styles/power-save-surfaces.css", `/* 由 scripts/power-save-surfaces.mjs 產生，不要手改 */\n${out.join("\n\n")}\n`);
console.log(glass.size, "塊面", out.reduce((n, b) => n + b.split("background-color").length - 1, 0), "條");
