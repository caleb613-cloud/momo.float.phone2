import type { CustomAppManifest, InstalledCustomApp } from "./custom-app-types";
import { normalizeCustomAppManifestId } from "./custom-app-storage";

// ── 自定義 APP 打包匯出 ──────────────────────────────
// 把本機安裝的 APP 反向打成市場同款 zip 包（manifest + 入口 + 資源），
// 供「編輯器匯出」與工坊「匯出檔案」工具複用；產物可直接走市場上傳/換包匯入。

function normalizePackagePath(value: string, fallback: string): string {
    const text = (value || fallback).replace(/\\/g, "/").replace(/^\.?\//, "").replace(/^\/+/, "").trim();
    return text || fallback;
}

function bytesFromDataUrl(dataUrl: string): Uint8Array {
    const comma = dataUrl.indexOf(",");
    if (comma < 0) return new Uint8Array();
    const meta = dataUrl.slice(0, comma).toLowerCase();
    const payload = dataUrl.slice(comma + 1);
    if (meta.includes(";base64")) {
        const binary = atob(payload);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        return bytes;
    }
    return new TextEncoder().encode(decodeURIComponent(payload));
}

const ICON_EXTENSIONS: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/svg+xml": "svg",
};

/** 獨立上傳的圖示不在資源清單裡：回傳要寫進包裡的路徑，不需要另寫就回 null。不覆蓋既有資源。 */
function iconToPack(app: InstalledCustomApp, iconPath: string, entryPath: string): { path: string; bytes: Uint8Array } | null {
    const icon = app.iconDataUrl ?? "";
    const extension = ICON_EXTENSIONS[icon.slice(5, icon.search(/[;,]/)).toLowerCase()];
    if (!icon.startsWith("data:") || !extension) return null;
    const assets = Object.values(app.assets);
    const taken = new Set([entryPath, "manifest.json", ...assets.map(asset => normalizePackagePath(asset.path, asset.path))]);
    const current = assets.find(asset => normalizePackagePath(asset.path, asset.path) === iconPath);
    if (current?.dataUrl === icon) return null;
    let path = iconPath;
    const fits = extension === "jpg" ? /\.jpe?g$/i.test(path) : path.toLowerCase().endsWith(`.${extension}`);
    if (!fits || taken.has(path)) {
        path = `app-icon.${extension}`;
        for (let index = 2; taken.has(path); index += 1) path = `app-icon-${index}.${extension}`;
    }
    return { path, bytes: bytesFromDataUrl(icon) };
}

/** 把本機安裝的 APP 打成 zip 包檔案（與市場釋出包同構，可直接匯入）。 */
export async function createCustomAppPackageFile(app: InstalledCustomApp): Promise<File> {
    const JSZip = (await import("jszip")).default;
    const zip = new JSZip();
    const manifest: CustomAppManifest = {
        ...app.manifest,
        name: app.name,
        version: app.version,
        author: app.author,
        description: app.description,
        permissions: app.permissions,
    };
    const entryPath = normalizePackagePath(manifest.entry || "index.html", "index.html");
    zip.file(entryPath, app.entryHtml);
    for (const asset of Object.values(app.assets)) {
        const path = normalizePackagePath(asset.path, asset.path);
        if (!path || path === "manifest.json" || path === entryPath) continue;
        zip.file(path, bytesFromDataUrl(asset.dataUrl));
    }
    const icon = iconToPack(app, normalizePackagePath(manifest.icon || "icon.png", "icon.png"), entryPath);
    if (icon) {
        zip.file(icon.path, icon.bytes);
        manifest.icon = icon.path;
    }
    zip.file("manifest.json", JSON.stringify({ ...manifest, entry: entryPath }, null, 2));
    const blob = await zip.generateAsync({ type: "blob", mimeType: "application/zip" });
    const manifestId = normalizeCustomAppManifestId(manifest.id, app.name);
    return new File([blob], `${manifestId}-${app.version}.zip`, { type: "application/zip" });
}
