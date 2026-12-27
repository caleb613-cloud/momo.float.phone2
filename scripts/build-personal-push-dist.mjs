#!/usr/bin/env node

import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildBundle, root } from "./personal-push-bundle.mjs";

mkdirSync(resolve(root, "public/ai-phone-push"), { recursive: true });
const { version, files } = buildBundle();
for (const [output, text] of files) writeFileSync(resolve(root, output), text);

console.log(`[personal-push-dist] 已產生個人離線推送部署包（${version}）。`);
