#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildBundle, pairs, root } from "./personal-push-bundle.mjs";

const lf = text => text.replaceAll("\r\n", "\n");
const failures = [];
for (const [output, text] of buildBundle().files) {
  if (lf(readFileSync(resolve(root, output), "utf8")) !== lf(text)) failures.push(`${output} 跟來源檔對不上`);
}

const forbiddenOrigin = "floatbubble.netlify.app";
for (const file of [...new Set(pairs.flat())]) {
  if (readFileSync(resolve(root, file), "utf8").includes(forbiddenOrigin)) {
    failures.push(`${file} 含有私有站点地址`);
  }
}

if (failures.length > 0) {
  console.error(failures.map(item => `- ${item}`).join("\n"));
  console.error("请运行 npm run push:build-dist 后重试。");
  process.exit(1);
}

console.log("[personal-push-dist] 源文件、公开部署包与通用站点配置一致。");
