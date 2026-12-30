import { DOCK_DEFAULT, type DesktopIconId, type IconPosition } from "@/lib/desktop-config";
import {
  appendMissingCustomAppIcons,
  createDefaultDesktopIconLayout,
  getDesktopIconLayoutItems,
  ICON_LAYOUT_STORAGE_KEY,
  ICON_LAYOUT_STORAGE_KEY_V1,
  loadDesktopFolders,
  loadDockLayout,
  normalizeDesktopFolders,
  normalizeDesktopIconLayout,
  normalizeDock,
  writeDesktopIconLayout,
  writeDockLayout,
  type DesktopFolderMap,
  type DesktopIconLayout
} from "@/lib/desktop-layout-storage";
import { DEFAULT_THEME_PROFILE, normalizeThemeProfile, type ThemeAssetType, type ThemeProfile } from "@/lib/theme-types";
import {
  collectThemeAssetIds,
  deleteThemeAsset,
  readThemeAssetRecords,
  readThemeProfile,
  writeThemeAssetRecords,
  writeThemeProfile,
  type ThemeAssetRecord
} from "@/lib/theme-storage";
import { kvGet } from "@/lib/kv-db";
import { GRID_COLS, GRID_ROWS, WIDGET_SIZE_CELLS, type DIYTemplateSlot, type DIYWidgetTemplate, type WidgetInstance, type WidgetSize } from "@/lib/widget-types";
import { createDefaultWidgets, loadDIYTemplates, loadWidgets, saveDIYTemplates, saveWidgets } from "@/lib/widget-storage";

const PACKAGE_SCHEMA = "ai-phone-theme-package";
const PACKAGE_VERSION = 1;

const ASSET_TYPES = new Set<ThemeAssetType>([
  "wallpaper",
  "icon_skin",
  "dock_skin",
  "font",
  "bg",
  "chat_bg",
  "sticker",
  "vn_scene",
  "vn_sprite"
]);

type ThemePackageAssetEntry = {
  id: string;
  type: ThemeAssetType;
  mimeType: string;
  path: string;
  updatedAt: string;
};

type ThemePackageManifest = {
  schema: typeof PACKAGE_SCHEMA;
  version: typeof PACKAGE_VERSION;
  exportedAt: string;
  themeProfile: ThemeProfile;
  desktop: {
    iconLayout: DesktopIconLayout;
    widgets: WidgetInstance[];
    diyTemplates: DIYWidgetTemplate[];
    /** v1 後補的可選欄位（舊包沒有）：dock 與資料夾隨包走，匯入不再丟 */
    dock?: DesktopIconId[];
    folders?: DesktopFolderMap;
  };
  assets: ThemePackageAssetEntry[];
};

export type ThemePackageSummary = {
  assetCount: number;
  widgetCount: number;
  diyTemplateCount: number;
  iconCount: number;
  hasWallpaper: boolean;
  hasFont: boolean;
};

export type InstalledThemePackage = {
  themeProfile: ThemeProfile;
  iconLayout: DesktopIconLayout;
  widgets: WidgetInstance[];
  diyTemplates: DIYWidgetTemplate[];
  summary: ThemePackageSummary;
  /** 恢復預設時重置後的 dock；舊主題包不含 dock（保留使用者當前 dock）時為 undefined */
  dock?: DesktopIconId[];
  /** 包裡帶的資料夾表；舊包沒有時為 undefined（桌面按無資料夾處理） */
  folders?: DesktopFolderMap;
};

export type CreateThemePackageInput = {
  themeProfile: ThemeProfile;
  iconLayout: DesktopIconLayout;
  widgets: WidgetInstance[];
};

export type CreatedThemePackage = {
  blob: Blob;
  fileName: string;
  summary: ThemePackageSummary;
  /** 主題有引用、但本機已經找不到的素材數（沒打包，引用也拿掉了） */
  missingAssetCount: number;
};

/** 清單裡沒給的桌面欄位：匯入時保留本機現有的 */
type MissingDesktopParts = { iconLayout: boolean; widgets: boolean };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("主題包清單格式無效");
  }
}

function normalizeAssetType(value: unknown): ThemeAssetType | null {
  if (typeof value !== "string") {
    return null;
  }
  return ASSET_TYPES.has(value as ThemeAssetType) ? (value as ThemeAssetType) : null;
}

function normalizeAssetEntries(raw: unknown): ThemePackageAssetEntry[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const entries = raw.flatMap((item): ThemePackageAssetEntry[] => {
    if (!item || typeof item !== "object") {
      return [];
    }

    const candidate = item as Record<string, unknown>;
    const type = normalizeAssetType(candidate.type);
    if (
      typeof candidate.id !== "string" ||
      !type ||
      typeof candidate.mimeType !== "string" ||
      typeof candidate.path !== "string"
    ) {
      return [];
    }

    return [{
      id: candidate.id.trim(),
      type,
      mimeType: candidate.mimeType,
      path: candidate.path,
      updatedAt: typeof candidate.updatedAt === "string" ? candidate.updatedAt : new Date().toISOString()
    }];
  });
  // 同一個編號只算一個（照寫入的結果，後面那筆為準）
  return Array.from(new Map(entries.map((entry) => [entry.id, entry])).values());
}

function normalizeWidgetSize(value: unknown): WidgetSize | null {
  if (typeof value !== "string") {
    return null;
  }
  return value in WIDGET_SIZE_CELLS ? (value as WidgetSize) : null;
}

function normalizeWidgets(raw: unknown): WidgetInstance[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  return raw.flatMap((item): WidgetInstance[] => {
    if (!item || typeof item !== "object") {
      return [];
    }

    const candidate = item as Record<string, unknown>;
    const size = normalizeWidgetSize(candidate.size);
    const page = typeof candidate.page === "number" && Number.isInteger(candidate.page) && candidate.page >= 1
      ? candidate.page
      : null;
    if (
      typeof candidate.id !== "string" ||
      typeof candidate.type !== "string" ||
      !size ||
      !page ||
      typeof candidate.row !== "number" ||
      !Number.isInteger(candidate.row) ||
      typeof candidate.col !== "number" ||
      !Number.isInteger(candidate.col)
    ) {
      return [];
    }

    const [rows, cols] = WIDGET_SIZE_CELLS[size];
    if (
      candidate.row < 1 ||
      candidate.col < 1 ||
      candidate.row + rows - 1 > GRID_ROWS ||
      candidate.col + cols - 1 > GRID_COLS
    ) {
      return [];
    }

    const config = candidate.config && typeof candidate.config === "object" && !Array.isArray(candidate.config)
      ? (candidate.config as Record<string, unknown>)
      : undefined;

    return [{
      id: candidate.id,
      type: candidate.type,
      size,
      page,
      row: candidate.row,
      col: candidate.col,
      ...(config ? { config } : {})
    }];
  });
}

function normalizeSlots(raw: unknown): DIYTemplateSlot[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  return raw.flatMap((item): DIYTemplateSlot[] => {
    if (!item || typeof item !== "object") {
      return [];
    }

    const candidate = item as Record<string, unknown>;
    if (
      typeof candidate.id !== "string" ||
      typeof candidate.top !== "number" ||
      typeof candidate.bottom !== "number" ||
      typeof candidate.left !== "number" ||
      typeof candidate.right !== "number"
    ) {
      return [];
    }

    return [{
      id: candidate.id,
      top: candidate.top,
      bottom: candidate.bottom,
      left: candidate.left,
      right: candidate.right
    }];
  });
}

function normalizeDIYTemplates(raw: unknown): DIYWidgetTemplate[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  return raw.flatMap((item): DIYWidgetTemplate[] => {
    if (!item || typeof item !== "object") {
      return [];
    }

    const candidate = item as Record<string, unknown>;
    const size = normalizeWidgetSize(candidate.size);
    const mode = candidate.mode === "code" ? "code" : candidate.mode === "image" ? "image" : null;
    if (typeof candidate.id !== "string" || typeof candidate.name !== "string" || !size || !mode) {
      return [];
    }

    const template: DIYWidgetTemplate = {
      id: candidate.id,
      name: candidate.name,
      size,
      mode
    };

    if (mode === "image") {
      if (typeof candidate.bgAssetId === "string") {
        template.bgAssetId = candidate.bgAssetId;
      }
      template.slots = normalizeSlots(candidate.slots);
    } else if (typeof candidate.htmlString === "string") {
      template.htmlString = candidate.htmlString;
    }

    return [template];
  });
}

function normalizeManifest(raw: unknown): { manifest: ThemePackageManifest; missing: MissingDesktopParts } {
  if (!raw || typeof raw !== "object") {
    throw new Error("主題包清單缺失");
  }

  const candidate = raw as Record<string, unknown>;
  if (candidate.schema !== PACKAGE_SCHEMA || candidate.version !== PACKAGE_VERSION) {
    throw new Error("不支援的主題包版本");
  }

  if (!isPlainRecord(candidate.themeProfile) || !isPlainRecord(candidate.desktop)) {
    throw new Error("主題包內容不完整，沒有匯入");
  }
  const desktop = candidate.desktop;
  const missing: MissingDesktopParts = {
    iconLayout: !isPlainRecord(desktop.iconLayout),
    widgets: !Array.isArray(desktop.widgets)
  };
  // 資料夾先歸一（成員按本機已裝過濾），佈局歸一時放行它們的 tile——
  // 否則 folder tile 會被當成不認識的圖示丟掉，整夾內容隨之蒸發
  const folders = desktop.folders !== undefined ? normalizeDesktopFolders(desktop.folders) : undefined;
  const iconLayout = normalizeDesktopIconLayout(desktop.iconLayout, folders ? new Set(Object.keys(folders)) : undefined);
  const dock = desktop.dock !== undefined ? normalizeDock(desktop.dock) : undefined;
  const widgets = normalizeWidgets(desktop.widgets);
  const diyTemplates = normalizeDIYTemplates(desktop.diyTemplates);
  const themeProfile = normalizeThemeProfile(candidate.themeProfile);

  const manifest: ThemePackageManifest = {
    schema: PACKAGE_SCHEMA,
    version: PACKAGE_VERSION,
    exportedAt: typeof candidate.exportedAt === "string" ? candidate.exportedAt : new Date().toISOString(),
    themeProfile,
    desktop: {
      iconLayout,
      widgets,
      diyTemplates,
      dock,
      folders
    },
    assets: normalizeAssetEntries(candidate.assets)
  };
  return { manifest, missing };
}
function collectDIYTemplateAssetIds(templates: DIYWidgetTemplate[]): string[] {
  return templates.map((template) => template.bgAssetId).filter((id): id is string => Boolean(id));
}

function collectPackageAssetIds(themeProfile: ThemeProfile, diyTemplates: DIYWidgetTemplate[]): string[] {
  return Array.from(new Set([
    ...collectThemeAssetIds(themeProfile),
    ...collectDIYTemplateAssetIds(diyTemplates)
  ]));
}

/** 不在素材庫裡、直接拿來顯示的網址 */
function isDirectAssetUrl(id: string): boolean {
  return /^(?:https?:|data:|blob:|\/|\.)/i.test(id);
}

/** 把主題裡每個素材引用換掉；回 null 代表拿掉這個引用 */
function mapProfileAssets(profile: ThemeProfile, map: (id: string) => string | null): ThemeProfile {
  const one = (id: string | null) => (id ? map(id) : null);
  const skins = (source: ThemeProfile["iconSkins"]): ThemeProfile["iconSkins"] =>
    Object.fromEntries(Object.entries(source).flatMap(([key, id]) => {
      const next = id ? map(id) : null;
      return next ? [[key, next]] : [];
    }));
  return normalizeThemeProfile({
    ...profile,
    wallpaperAssetId: one(profile.wallpaperAssetId),
    wallpaperLibrary: profile.wallpaperLibrary.map(map).filter(Boolean),
    fontAssetId: one(profile.fontAssetId),
    dockSkinAssetId: one(profile.dockSkinAssetId),
    iconSkins: skins(profile.iconSkins),
    iconSchemes: profile.iconSchemes.map((scheme) => ({ ...scheme, iconSkins: skins(scheme.iconSkins) }))
  });
}

/** 匯出用：圖片元件已經刪掉的照片槽，舊照片不跟著出去。只濾匯出的那一份，桌面上的元件資料不動 */
function stripRemovedSlotImages(widgets: WidgetInstance[], templates: DIYWidgetTemplate[]): WidgetInstance[] {
  return widgets.map((widget) => {
    if (!widget.config || !widget.type.startsWith("diy-")) return widget;
    const template = templates.find((item) => item.id === widget.type);
    // 程式元件的設定鍵是它自己定的，不猜
    if (template?.mode === "code") return widget;
    const slots = new Set((template?.slots ?? []).map((slot) => `img-${slot.id}`));
    const config = Object.fromEntries(
      Object.entries(widget.config).filter(([key]) => !key.startsWith("img-") || slots.has(key))
    );
    return { ...widget, config };
  });
}

function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function templateContent(template: DIYWidgetTemplate): string {
  const [normalized] = normalizeDIYTemplates([template]);
  return normalized ? JSON.stringify({ ...normalized, id: "" }) : "";
}

/**
 * 包裡的元件併進本機元件庫：本機的一個都不拿掉（主題預設和桌面還在用）。
 * 同編號但內容不同的，包裡那份換一個新編號。
 */
function mergeDIYTemplates(
  local: DIYWidgetTemplate[],
  incoming: DIYWidgetTemplate[],
  hasAsset: (id: string) => boolean
): { templates: DIYWidgetTemplate[]; renamed: Map<string, string> } {
  const templates = [...local];
  const renamed = new Map<string, string>();
  const content = (template: DIYWidgetTemplate) => templateContent(
    template.bgAssetId && !hasAsset(template.bgAssetId) ? { ...template, bgAssetId: undefined } : template
  );
  for (const template of incoming) {
    const current = templates.find((item) => item.id === template.id);
    if (!current) {
      templates.push(template);
      continue;
    }
    const wanted = content(template);
    if (content(current) === wanted) continue;
    let id = `${template.id}~${shortHash(wanted)}`;
    let existing = templates.find((item) => item.id === id);
    for (let n = 2; existing && content(existing) !== wanted; n++) {
      id = `${template.id}~${shortHash(wanted)}-${n}`;
      existing = templates.find((item) => item.id === id);
    }
    renamed.set(template.id, id);
    if (!existing) templates.push({ ...template, id });
  }
  return { templates, renamed };
}

/** 包裡的素材撞到本機同編號、內容不同的：換新編號，本機那張不蓋掉 */
async function resolveAssetConflicts(records: ThemeAssetRecord[]) {
  const renamed = new Map<string, string>();
  const writes: ThemeAssetRecord[] = [];
  for (const record of records) {
    const payload = dataUrlBase64(record.dataUrl);
    let id = record.id;
    for (let n = 1; ; n++) {
      const [current] = await readThemeAssetRecords([id]);
      if (!current) {
        writes.push({ ...record, id });
        break;
      }
      if (dataUrlBase64(current.dataUrl) === payload) break;
      // 新編號由內容決定，同一包匯第二次不會再多存一份
      id = `${record.id}~${shortHash(payload)}${n > 1 ? `-${n}` : ""}`;
    }
    if (id !== record.id) renamed.set(record.id, id);
  }
  return { renamed, writes };
}

function collectResetDeleteAssetIds(themeProfile: ThemeProfile, diyTemplates: DIYWidgetTemplate[]): string[] {
  const wallpaperLibrary = new Set(themeProfile.wallpaperLibrary);
  // 桌布庫和自訂元件恢復預設後還在，它們用到的圖不能刪
  const kept = new Set([...wallpaperLibrary, ...collectDIYTemplateAssetIds(diyTemplates)]);
  const iconIds = Object.values(themeProfile.iconSkins).filter((value): value is string => Boolean(value));
  const iconSchemeIds = themeProfile.iconSchemes.flatMap((scheme) =>
    Object.values(scheme.iconSkins).filter((value): value is string => Boolean(value))
  );
  return Array.from(new Set([
    themeProfile.wallpaperAssetId && !wallpaperLibrary.has(themeProfile.wallpaperAssetId)
      ? themeProfile.wallpaperAssetId
      : "",
    themeProfile.fontAssetId ?? "",
    themeProfile.dockSkinAssetId ?? "",
    ...iconIds,
    ...iconSchemeIds
  ].filter((id) => id && !kept.has(id))));
}

function extensionForMimeType(mimeType: string): string {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/webp") return "webp";
  if (mimeType === "image/svg+xml") return "svg";
  if (mimeType === "font/ttf") return "ttf";
  if (mimeType === "font/otf") return "otf";
  if (mimeType === "font/woff") return "woff";
  if (mimeType === "font/woff2") return "woff2";
  return "bin";
}

function assetPath(record: ThemeAssetRecord, index: number): string {
  const safeId = record.id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "asset";
  return `assets/${String(index + 1).padStart(3, "0")}-${safeId}.${extensionForMimeType(record.mimeType)}`;
}

function dataUrlBase64(dataUrl: string): string {
  const commaIndex = dataUrl.indexOf(",");
  return commaIndex >= 0 ? dataUrl.slice(commaIndex + 1) : dataUrl;
}

function makeSummary(manifest: ThemePackageManifest): ThemePackageSummary {
  const iconCount = getDesktopIconLayoutItems(manifest.desktop.iconLayout)
    .filter((item): item is IconPosition => Boolean(item)).length;

  return {
    assetCount: manifest.assets.length,
    widgetCount: manifest.desktop.widgets.length,
    diyTemplateCount: manifest.desktop.diyTemplates.length,
    iconCount,
    hasWallpaper: Boolean(manifest.themeProfile.wallpaperAssetId || manifest.themeProfile.wallpaperLibrary.length > 0),
    hasFont: Boolean(manifest.themeProfile.fontAssetId)
  };
}

function packageFileName(themeProfile: ThemeProfile): string {
  const name = (themeProfile.name || "theme").replace(/[\\/:*?"<>|]+/g, "-").trim() || "theme";
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
  // 用標準 .zip 字尾：iOS/桌面都原生識別，選擇器不置灰。匯入端按包內
  // manifest.json 校驗內容，舊的 .ai-theme 檔案仍可正常匯入。
  return `${name}-${stamp}.zip`;
}

async function loadZip(file: File) {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(await file.arrayBuffer()).catch(() => { throw new Error("這不是主題包，要選匯出的主題 .zip"); });
  const manifestFile = zip.file("manifest.json");
  if (!manifestFile) {
    throw new Error("主題包缺少 manifest.json");
  }

  const rawManifest = safeJsonParse(await manifestFile.async("text"));
  const { manifest, missing } = normalizeManifest(rawManifest);
  for (const asset of manifest.assets) {
    if (!zip.file(asset.path)) {
      throw new Error(`主題包缺少資源：${asset.path}`);
    }
  }
  return { zip, manifest, missing };
}

export async function createThemePackageBlob(input: CreateThemePackageInput): Promise<CreatedThemePackage> {
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  const fullProfile = normalizeThemeProfile(input.themeProfile);
  // 桌布庫是自己的收藏，包裡只帶正在用的那張
  const sourceProfile = {
    ...fullProfile,
    wallpaperLibrary: fullProfile.wallpaperAssetId ? [fullProfile.wallpaperAssetId] : []
  };
  const sourceTemplates = loadDIYTemplates();
  const referencedIds = collectPackageAssetIds(sourceProfile, sourceTemplates);
  const assetRecords = await readThemeAssetRecords(referencedIds);
  const foundIds = new Set(assetRecords.map((record) => record.id));
  const available = (id: string) => foundIds.has(id) || isDirectAssetUrl(id);
  // 找不到的素材不留空引用在包裡
  const themeProfile = mapProfileAssets(sourceProfile, (id) => (available(id) ? id : null));
  const diyTemplates = sourceTemplates.map((template) =>
    template.bgAssetId && !available(template.bgAssetId) ? { ...template, bgAssetId: undefined } : template
  );
  const assets = assetRecords.map((record, index) => ({
    id: record.id,
    type: record.type,
    mimeType: record.mimeType,
    path: assetPath(record, index),
    updatedAt: record.updatedAt
  }));

  assetRecords.forEach((record, index) => {
    zip.file(assets[index].path, dataUrlBase64(record.dataUrl), { base64: true });
  });

  // dock 與資料夾隨包走：佈局裡的 folder tile 要靠資料夾表才放得行，
  // 不帶的話匯出即丟（tile 被歸一化過濾、成員沒處可查）
  const exportFolders = loadDesktopFolders();
  const manifest: ThemePackageManifest = {
    schema: PACKAGE_SCHEMA,
    version: PACKAGE_VERSION,
    exportedAt: new Date().toISOString(),
    themeProfile,
    desktop: {
      iconLayout: normalizeDesktopIconLayout(input.iconLayout, new Set(Object.keys(exportFolders))),
      widgets: stripRemovedSlotImages(normalizeWidgets(input.widgets), diyTemplates),
      diyTemplates,
      dock: loadDockLayout(),
      folders: exportFolders
    },
    assets
  };

  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  const blob = await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 }
  });

  return {
    blob,
    fileName: packageFileName(themeProfile),
    summary: makeSummary(manifest),
    missingAssetCount: referencedIds.filter((id, index) => !available(id) && referencedIds.indexOf(id) === index).length
  };
}

export async function inspectThemePackageFile(file: File): Promise<ThemePackageSummary> {
  const { manifest } = await loadZip(file);
  return makeSummary(manifest);
}

/**
 * 主題包已裝好、請桌面重新整理（detail 帶 installThemePackageFile 的返回值）。
 * 資源集市在 lib 裡夠不著外觀頁那兩個 React 回撥，改派這個事件，
 * 桌面 shell 走與外觀頁匯入完全相同的落地路徑。
 */
export const THEME_PACKAGE_INSTALLED_EVENT = "ai-phone-theme-package-installed";

export async function installThemePackageFile(file: File): Promise<InstalledThemePackage> {
  const { zip, manifest, missing } = await loadZip(file);
  const records: ThemeAssetRecord[] = [];

  for (const asset of manifest.assets) {
    const base64 = await zip.file(asset.path)!.async("base64");
    records.push({
      id: asset.id,
      type: asset.type,
      mimeType: asset.mimeType,
      dataUrl: `data:${asset.mimeType};base64,${base64}`,
      updatedAt: asset.updatedAt
    });
  }

  // 包裡沒帶、本機也沒有的引用要拿掉，所以先查清楚本機有哪些
  const localTemplates = loadDIYTemplates();
  const packaged = new Set(records.map((record) => record.id));
  const wanted = [
    ...collectPackageAssetIds(manifest.themeProfile, manifest.desktop.diyTemplates),
    ...collectDIYTemplateAssetIds(localTemplates)
  ].filter((id) => !packaged.has(id) && !isDirectAssetUrl(id));
  const local = new Set((await readThemeAssetRecords(wanted)).map((record) => record.id));

  const { renamed, writes } = await resolveAssetConflicts(records);
  await writeThemeAssetRecords(writes);
  const remap = (id: string) => {
    if (packaged.has(id)) return renamed.get(id) ?? id;
    return local.has(id) || isDirectAssetUrl(id) ? id : null;
  };
  const imported = mapProfileAssets(manifest.themeProfile, remap);
  // 桌布庫是併起來：自己上傳的留著，包裡的接在後面
  const themeProfile = writeThemeProfile({
    ...imported,
    wallpaperLibrary: Array.from(new Set([...readThemeProfile().wallpaperLibrary, ...imported.wallpaperLibrary]))
  });
  const incoming = manifest.desktop.diyTemplates.map((template) =>
    template.bgAssetId ? { ...template, bgAssetId: remap(template.bgAssetId) ?? undefined } : template
  );
  const merged = mergeDIYTemplates(localTemplates, incoming, (id) =>
    local.has(id) || packaged.has(id) || isDirectAssetUrl(id) || writes.some((record) => record.id === id)
  );
  saveDIYTemplates(merged.templates);

  const widgets = missing.widgets
    ? loadWidgets()
    : manifest.desktop.widgets.map((widget) => {
      const type = merged.renamed.get(widget.type);
      return type ? { ...widget, type: type as WidgetInstance["type"] } : widget;
    });
  if (!missing.widgets) saveWidgets(widgets);

  let iconLayout: DesktopIconLayout;
  let folders = manifest.desktop.folders;
  if (missing.iconLayout) {
    // 包裡沒帶桌面排版：本機的原樣保留
    folders ??= loadDesktopFolders();
    iconLayout = readCurrentIconLayout(new Set(Object.keys(folders)));
  } else {
    // 主題包佈局不含本機安裝的自定義 app 圖示，補回空位，避免匯入後 app 從桌面消失
    const packageDock = manifest.desktop.dock ?? loadDockLayout();
    const packageFolderIds = folders ? new Set(Object.keys(folders)) : undefined;
    // 補自定義 app 圖示時，藏在包內資料夾裡的成員也算"已在桌面"，別鋪重複的
    const folderMembers = Object.values(folders ?? {}).flatMap((f) => f.icons);
    iconLayout = writeDesktopIconLayout(
      appendMissingCustomAppIcons(manifest.desktop.iconLayout, widgets, [...packageDock, ...folderMembers]),
      packageFolderIds
    );
  }

  return {
    themeProfile,
    iconLayout,
    widgets,
    diyTemplates: merged.templates,
    dock: manifest.desktop.dock,
    folders,
    summary: makeSummary(manifest)
  };
}

function readCurrentIconLayout(folderIds: Set<string>): DesktopIconLayout {
  const raw = kvGet(ICON_LAYOUT_STORAGE_KEY) ?? kvGet(ICON_LAYOUT_STORAGE_KEY_V1);
  try {
    return normalizeDesktopIconLayout(raw ? JSON.parse(raw) : null, folderIds);
  } catch {
    return normalizeDesktopIconLayout(null);
  }
}

export async function resetThemePackageState(): Promise<InstalledThemePackage> {
  const previousProfile = readThemeProfile();
  const previousTemplates = loadDIYTemplates();
  const assetIds = collectResetDeleteAssetIds(previousProfile, previousTemplates);
  await Promise.all(assetIds.map((id) => deleteThemeAsset(id)));

  const themeProfile = writeThemeProfile({
    ...DEFAULT_THEME_PROFILE,
    wallpaperAssetId: null,
    wallpaperLibrary: previousProfile.wallpaperLibrary
  });
  const widgets = createDefaultWidgets();
  // dock 一併恢復出廠，否則被拖出 dock 的預設圖示（如設定）會在重置後徹底丟失
  const dock = writeDockLayout([...DOCK_DEFAULT]);
  // 出廠佈局只含內建圖示，把已安裝的自定義 app 圖示補回空位，避免重置後 app 從桌面消失
  const iconLayout = writeDesktopIconLayout(
    appendMissingCustomAppIcons(createDefaultDesktopIconLayout(widgets), widgets, dock)
  );
  saveDIYTemplates(previousTemplates);
  saveWidgets(widgets);

  return {
    themeProfile,
    iconLayout,
    widgets,
    dock,
    folders: {},
    diyTemplates: previousTemplates,
    summary: {
      assetCount: new Set([...previousProfile.wallpaperLibrary, ...collectDIYTemplateAssetIds(previousTemplates)]).size,
      widgetCount: widgets.length,
      diyTemplateCount: previousTemplates.length,
      iconCount: getDesktopIconLayoutItems(iconLayout).length,
      hasWallpaper: previousProfile.wallpaperLibrary.length > 0,
      hasFont: false
    }
  };
}
