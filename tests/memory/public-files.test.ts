// public 每次部署都整份複製一次：不放用不到的大檔，程式和 CSS 寫的路徑也都要真的有檔。
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BOOK_ART } from "../../components/reading/reading-book-art";
import { STORY_SCRIPT_BOOKS, storyScriptCover } from "../../lib/story-scripts";

const ROOT = resolve(__dirname, "../..");
const walk = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]);
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
const inPublic = (url: string) => existsSync(join(ROOT, "public", decodeURIComponent(url)));
const files = walk("public");

test("模型：旁邊不放 .bin；放進來的 .glb 都在築境的清單裡，沒有靠外部檔案", () => {
  assert.deepEqual(files.filter(file => file.endsWith(".bin")), [], ".glb 自己就包著資料，.bin 是轉檔剩下的，不用上傳");
  const list = read("components/world-builder/scene-store.ts");
  for (const file of files.filter(item => /\.(?:glb|gltf)$/.test(item))) {
    assert.ok(list.includes(`"${file.slice(6)}"`), `${file}：清單沒有用到，不要放進 public`);
    const data = readFileSync(join(ROOT, file)), json = JSON.parse(data.toString("utf8", 20, 20 + data.readUInt32LE(12)));
    assert.deepEqual([...(json.buffers ?? []), ...(json.images ?? [])].filter((item: { uri?: string }) => item.uri && !item.uri.startsWith("data:")), [], `${file} 靠外部檔案`);
  }
});

test("程式和 CSS 裡寫死的 public 路徑都有檔", () => {
  const path = /["'`(](\/(?!\/|api\/|_next\/)[^"'`()$?#\n]*\.(?:webp|png|jpe?g|gif|svg|ico|woff2?|ttf|otf|glb|gltf|hdr|geo\.json|js|mp3|wav|mp4))["'`)]/gi;
  let seen = 0;
  for (const file of [...["app", "components", "lib", "styles"].flatMap(walk), ...files].filter(item => /\.(?:tsx?|css|webmanifest)$/.test(item) || item === "public/manifest.json" || item === "public/sw.js")) {
    // 舊路徑對照表：左邊那欄本來就沒有檔，只看換成的那一欄
    const text = read(file).replace(/\\u([0-9a-fA-F]{4})/g, (_all, hex: string) => String.fromCharCode(parseInt(hex, 16))).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "").replace(/^\s*"\/models\/[^"]*":/gm, "");
    for (const [, url] of text.matchAll(path)) { seen += 1; assert.ok(inPublic(url), `${file} 用到 ${url}，但 public 裡沒有`); }
  }
  assert.ok(seen > 600, `只認到 ${seen} 個路徑`);
});

test("檔名是組出來的那幾批也都有檔", () => {
  const urls = [
    ...BOOK_ART.flatMap(({ spine, cover }) => [spine.src, spine.src.replace("spine-", "night-"), cover.src, cover.shadow]),
    ...STORY_SCRIPT_BOOKS.flatMap(({ id }) => [storyScriptCover(id), storyScriptCover(id, true)]),
    ...["champagne", "coupe", "highball", "hot-drink", "martini", "old-fashioned"].flatMap(kind => [`/art/mixology/${kind}.webp`, `/art/mixology/${kind}-dark.webp`]), "/art/mixology/tulip.webp",
    ...["beauty", "digital", "fashion", "food", "home", "stationery"].map(key => `/art/shopping/${key}.webp`),
    ...["note", "page", "linen", "watercolor", "wall", "ticket"].map(key => `/art/xiaohongshu/${key}.webp`),
    ...["cloth", "cloth-dark", "envelope", "envelope-dark"].map(key => `/art/letters/${key}.webp`),
    ...[...read("components/world-builder/scene-store.ts").matchAll(/"\/models\/([^"]+)\.glb"/g)].map(([, name]) => `/models/_thumbs/${name.replace(/\//g, "__")}.webp`),
  ];
  assert.ok(urls.length > 80);
  for (const url of urls) assert.ok(inPublic(url), `少了 ${url}`);
});
