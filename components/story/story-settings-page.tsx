"use client";

import { clipText } from "@/lib/clip-text";
import { CharLimitInput } from "@/components/ui/char-limit-input";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeftIcon, PhotoIcon, PlusIcon, TrashIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Maximize2, Play, Download, Upload } from "lucide-react";
import { TextExpandModal } from "@/components/ui/modal";
import { CustomStatusFrame } from "@/components/chat/custom-status-frame";
import { StoryPaginationManager, type StoryBranchCreateInput } from "@/components/story/story-pagination-manager";
import { downloadFile } from "@/lib/download-utils";
import type { Character } from "@/lib/character-types";
import type { PresetConfig } from "@/lib/settings-types";
import { currentPresetName } from "@/lib/preset-brand-lines";
import { STORY_TAGS, promptFitsTags } from "@/lib/prompt-tags";
import { effectiveStorySettings, proseSchemesFor, storyProseShown, upgradeStoryProsePrompt } from "@/lib/story-storage";
import { userPronouns } from "@/lib/user-pronouns";
import type { StoryCharacterSettings, StoryGroup, StoryProseStyleScheme, StoryQuickInputScheme, StorySchemeRepository, StorySession, StoryTailScheme, StoryUiPrefs } from "@/lib/story-storage";
import {
  STORY_DEFAULT_STATUS_RENDER,
  STORY_DEFAULT_THEATER_RENDER,
  STORY_DEFAULT_QUICK_INPUT_OPTIONS,
} from "@/lib/story-storage";

// 相容舊匯入（story-app-base 從這裡取渲染畫布常量）
export { STORY_DEFAULT_STATUS_RENDER, STORY_DEFAULT_THEATER_RENDER };

export const STORY_SETTINGS_PAGES = [
  { id: "writing", title: "寫法" },
  { id: "reading", title: "閱讀和語音" },
  { id: "input", title: "輸入和小手機" },
  { id: "tail", title: "狀態列和小劇場" },
  { id: "advanced", title: "進階" },
] as const;
type StorySettingsPageId = (typeof STORY_SETTINGS_PAGES)[number]["id"];

/** all＝劇情設定第一頁；catalog＝這一本的目錄；其他＝直接打開那個內頁，返回到第一頁 */
export type StorySettingsView = "all" | "catalog" | StorySettingsPageId;

type StorySettingsPageProps = {
  view?: StorySettingsView;
  characters: Character[];
  activeCharacterId: string;
  activeGroupId: string;
  groups: StoryGroup[];
  ownerSessions: StorySession[];
  activeSessionId: string;
  userName: string;
  userGender?: string | null;
  uiPrefs: StoryUiPrefs;
  hideSpoilers: boolean;
  onHideSpoilersChange: (hide: boolean) => void;
  settings: StoryCharacterSettings;
  /** 文風、狀態列、小劇場、快捷輸入的方案，所有角色共用 */
  schemeRepo: StorySchemeRepository;
  boundPreset: PresetConfig | null;
  foldTags: string;
  contextExcludedTags: string;
  onClose: () => void;
  onShelf: () => void;
  onGroupRename: (groupId: string, name: string) => void;
  onGroupDelete: (groupId: string) => void;
  onSessionSelect: (sessionId: string) => void;
  onBranchCreate: (input: StoryBranchCreateInput) => void;
  onBranchDelete: (sessionIds: string[]) => void;
  onSessionUpdate: (sessionId: string, updates: Partial<StorySession>) => void;
  onExportSession: (sessionId: string) => void;
  onExportAll: () => void;
  onUiPrefsChange: (prefs: StoryUiPrefs) => void;
  onSettingsChange: (settings: StoryCharacterSettings) => void;
  /** 編輯公用倉庫裡的方案定義（新增/刪除/改名/改內容都在這裡落盤）。 */
  onSchemeRepoChange: (repo: StorySchemeRepository) => void;
  onTagsChange: (foldTags: string, contextExcludedTags: string) => void;
  onOpenCss: () => void;
  onRebuildCache: () => void;
};

function ProseStyleEditor({
  schemes,
  activeId,
  onChange,
}: {
  schemes: StoryProseStyleScheme[];
  activeId: string;
  onChange: (schemes: StoryProseStyleScheme[], activeId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 1500);
    return () => window.clearTimeout(timer);
  }, [saved]);
  const active = schemes.find((item) => item.id === activeId) || schemes[0];
  const updateActive = (updates: Partial<StoryProseStyleScheme>) => {
    onChange(schemes.map((item) => item.id === active.id ? { ...item, ...updates } : item), active.id);
  };

  return (
    <div className="story-scheme-editor story-prose-style-editor">
      <div className="story-settings-label-row"><label>文風</label><span>所有角色共用，各自選一套</span></div>
      <div className="story-settings-inline story-settings-inline-with-save">
        <select value={active.id} onChange={(event) => onChange(schemes, event.target.value)}>
          {schemes.map((item) => <option key={item.id} value={item.id}>{storyProseShown(item).label}</option>)}
        </select>
        <button type="button" aria-label="新增文風方案" onClick={() => {
          const id = `story-style-${Date.now()}`;
          const next = [...schemes, { id, name: `文風方案 ${schemes.length + 1}`, prompt: "" }];
          onChange(next, id);
        }}><PlusIcon width={16} /></button>
        <button type="button" aria-label="刪除文風方案" disabled={schemes.length <= 1} onClick={() => {
          if (schemes.length <= 1) return;
          if (!window.confirm(`刪除文風方案「${active.name}」？所有角色都會少掉這套，無法復原。`)) return;
          const next = schemes.filter((item) => item.id !== active.id);
          onChange(next, next[0].id);
        }}><TrashIcon width={16} /></button>
        <button type="button" className="story-scheme-save" onClick={() => { onChange(schemes, active.id); setSaved(true); }}>{saved ? "已儲存" : "儲存"}</button>
      </div>
      {storyProseShown(active).note ? <p className="style-note" aria-live="polite">{storyProseShown(active).note}</p> : null}
      <input value={active.name} onChange={(event) => updateActive({ name: event.target.value })} placeholder="文風方案名稱" />
      <div className="story-prompt-textarea-wrap">
        <textarea
          value={upgradeStoryProsePrompt(active.prompt)}
          onChange={(event) => updateActive({ prompt: event.target.value })}
          placeholder="想要他怎麼寫，例如節奏、用詞、多寫什麼"
        />
        <button type="button" className="story-prompt-expand" onClick={() => setExpanded(true)} aria-label="放大編輯文風提示詞" title="放大編輯">
          <Maximize2 size={14} />
        </button>
      </div>
      <p className="story-settings-note">改了內容，用同一套的角色都會跟著變。</p>
      {expanded ? (
        <TextExpandModal
          title={`${active.name || "文風方案"} · 文風要求`}
          value={upgradeStoryProsePrompt(active.prompt)}
          onChange={(prompt) => updateActive({ prompt })}
          placeholder="想要正文怎麼寫。狀態列、小劇場的格式不用寫在這裡。"
          onClose={() => setExpanded(false)}
        />
      ) : null}
    </div>
  );
}

function SettingCard({ title, hint, action, children }: { title?: string; hint?: string; /** 標題右邊的小按鈕 */ action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="story-settings-card">
      {title ? (
        <div className="story-settings-card-head">
          <div>
            <h2>{title}</h2>
            {hint ? <p>{hint}</p> : null}
          </div>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

function ToggleRow({ title, detail, checked, onChange }: { title: string; detail?: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="story-settings-toggle-row">
      <span><strong>{title}</strong>{detail ? <small>{detail}</small> : null}</span>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

function SchemeEditor({
  label,
  schemes,
  activeId,
  tag,
  contextNote,
  onChange,
}: {
  label: string;
  schemes: StoryTailScheme[];
  activeId: string;
  tag: string;
  contextNote: string;
  onChange: (schemes: StoryTailScheme[], activeId: string) => void;
}) {
  const active = schemes.find((item) => item.id === activeId) || schemes[0];
  const [editorOpen, setEditorOpen] = useState(false);
  const [draftSchemes, setDraftSchemes] = useState<StoryTailScheme[]>(schemes);
  const [draftId, setDraftId] = useState(active.id);
  const draft = draftSchemes.find((item) => item.id === draftId) || draftSchemes[0] || active;
  const [previewHtml, setPreviewHtml] = useState(draft.renderHtml || "");
  const [expandedField, setExpandedField] = useState<"prompt" | "render" | null>(null);
  useEffect(() => {
    if (editorOpen) return;
    setDraftSchemes(schemes);
    setDraftId(active.id);
    setPreviewHtml(active.renderHtml || "");
  }, [active.id, active.renderHtml, editorOpen, schemes]);

  const updateDraft = (updates: Partial<StoryTailScheme>) => {
    setDraftSchemes((items) => items.map((item) => item.id === draft.id ? { ...item, ...updates } : item));
  };
  const openEditor = () => {
    setDraftSchemes(schemes.map((item) => ({ ...item })));
    setDraftId(active.id);
    setPreviewHtml(active.renderHtml || "");
    setEditorOpen(true);
  };
  const closeEditor = () => {
    setEditorOpen(false);
    setExpandedField(null);
  };

  // ── 方案匯入匯出 ──────────────────────────────────────────
  // 匯出：當前型別的全部方案打包成一個 JSON 檔案（去掉本機 id，匯入時重新生成）；
  // 匯入：識別匯出檔案 / 方案陣列 / 單個方案物件，合併進編輯列表，重名自動加序號。
  const kind = tag === "story_theater" ? "theater" : "status";
  const kindLabel = tag === "story_theater" ? "小劇場" : "狀態列";
  const fileRef = useRef<HTMLInputElement | null>(null);

  const exportSchemes = async () => {
    try {
      const payload = {
        type: "ai-phone-story-scheme",
        version: 1,
        kind,
        schemes: draftSchemes.map((item) => ({ name: item.name, prompt: item.prompt, renderHtml: item.renderHtml || "", preview: item.preview || "" })),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      await downloadFile(blob, `劇情${kindLabel}方案.json`);
    } catch (err) {
      alert(err instanceof Error ? err.message : "匯出失敗，請重試");
    }
  };

  const importSchemes = async (file: File) => {
    try {
      let parsed: unknown;
      try { parsed = JSON.parse(await file.text()); } catch { throw new Error("檔案不是有效的 JSON，請確認是方案匯出檔案"); }
      let incoming: unknown[];
      if (Array.isArray(parsed)) incoming = parsed;
      else if (parsed && typeof parsed === "object") {
        const wrapper = parsed as { kind?: string; schemes?: unknown; name?: unknown; prompt?: unknown; renderHtml?: unknown };
        // 帶 kind 標記的檔案導錯了編輯器時直接攔下，避免狀態列/小劇場互串
        if (typeof wrapper.kind === "string" && wrapper.kind !== kind) {
          throw new Error(`這是「${wrapper.kind === "theater" ? "小劇場" : "狀態列"}」方案檔案，請在對應的方案編輯器裡匯入`);
        }
        if (Array.isArray(wrapper.schemes)) incoming = wrapper.schemes;
        else if (typeof wrapper.name === "string" || typeof wrapper.prompt === "string" || typeof wrapper.renderHtml === "string") incoming = [wrapper];
        else throw new Error("沒有找到有效的方案（至少要有名稱、要他怎麼寫或顯示的樣子）");
      } else throw new Error("檔案內容不是有效的方案資料");

      const sanitize = (raw: unknown): StoryTailScheme | null => {
        if (!raw || typeof raw !== "object") return null;
        const item = raw as Record<string, unknown>;
        const name = typeof item.name === "string" ? clipText(item.name.trim(), 40) : "";
        const prompt = typeof item.prompt === "string" ? item.prompt : "";
        const renderHtml = typeof item.renderHtml === "string" ? item.renderHtml : "";
        const preview = typeof item.preview === "string" ? item.preview : "";
        if (!name && !prompt.trim() && !renderHtml.trim()) return null;
        return { id: `${tag}-import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: name || "匯入的方案", prompt, renderHtml, preview };
      };
      const imported = incoming.map(sanitize).filter((item): item is StoryTailScheme => item !== null);
      if (!imported.length) throw new Error("沒有找到有效的方案（至少要有名稱、要他怎麼寫或顯示的樣子）");

      // 名字照加進去那一刻的清單比：前一份還在讀就又匯入一份，也不會撞名
      const rename = (existing: Set<string>) => imported.map((item) => {
        if (!existing.has(item.name)) { existing.add(item.name); return item; }
        let n = 2;
        while (existing.has(`${item.name} ${n}`)) n += 1;
        const name = `${item.name} ${n}`;
        existing.add(name);
        return { ...item, name };
      });
      setDraftSchemes((items) => [...items, ...rename(new Set(items.map((item) => item.name)))]);
      setDraftId(imported[0].id);
      setPreviewHtml(imported[0].renderHtml || "");
    } catch (err) {
      alert(err instanceof Error ? err.message : "匯入失敗，請重試");
    }
  };

  return (
    <div className="story-scheme-editor">
      <button type="button" className="story-tail-editor-entry" onClick={openEditor}>
        <span><strong>{label}</strong><small>{active.name} · {contextNote}</small></span>
        <ChevronLeftIcon width={17} style={{ transform: "rotate(180deg)" }} />
      </button>

      {editorOpen ? (
        <div className="story-tail-editor-overlay" onClick={closeEditor}>
          <section className="story-tail-editor-modal" role="dialog" aria-modal="true" aria-label={`自訂${label}`} onClick={(event) => event.stopPropagation()}>
            <header className="story-tail-editor-header">
              <strong>自訂{tag === "story_theater" ? "小劇場" : "狀態列"}</strong>
              <button type="button" onClick={closeEditor} aria-label="關閉"><XMarkIcon width={19} /></button>
            </header>

            <div className="story-tail-editor-scroll">
              <div className="story-tail-scheme-row">
                <select value={draft.id} onChange={(event) => {
                  const next = draftSchemes.find((item) => item.id === event.target.value);
                  setDraftId(event.target.value);
                  setPreviewHtml(next?.renderHtml || "");
                }}>
                  {draftSchemes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
                <button type="button" aria-label={`新增${label}`} onClick={() => {
                  const id = `${tag}-${Date.now()}`;
                  const next: StoryTailScheme = { id, name: `${label} ${draftSchemes.length + 1}`, prompt: `在正文末尾輸出 <${tag}>...</${tag}>。`, renderHtml: "", preview: "" };
                  setDraftSchemes((items) => [...items, next]);
                  setDraftId(id);
                  setPreviewHtml("");
                }}><PlusIcon width={16} /></button>
                <button type="button" aria-label={`刪除${label}`} disabled={draftSchemes.length <= 1} onClick={() => {
                  if (draftSchemes.length <= 1) return;
                  const next = draftSchemes.filter((item) => item.id !== draft.id);
                  setDraftSchemes(next);
                  setDraftId(next[0].id);
                  setPreviewHtml(next[0].renderHtml || "");
                }}><TrashIcon width={16} /></button>
                <button type="button" aria-label={`匯出${label}`} title={`匯出全部${label}為檔案`} onClick={() => void exportSchemes()}><Download size={15} /></button>
                <button type="button" aria-label={`匯入${label}`} title={`從檔案匯入${label}`} onClick={() => fileRef.current?.click()}><Upload size={15} /></button>
              </div>
              <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void importSchemes(file);
                event.target.value = "";
              }} />
              <p className="story-tail-io-note">匯出會把全部{kindLabel}存成一個檔案；匯入會加到這份清單後面，按「儲存並啟用」才算數。所有角色共用同一份清單，各自選一套。</p>
              <input className="story-tail-name-input" value={draft.name} onChange={(event) => updateDraft({ name: event.target.value })} placeholder="方案名稱" />

              <div className="story-tail-field-head"><strong>要他怎麼寫</strong><small>會照原文送給他</small></div>
              <div className="story-prompt-textarea-wrap">
                <textarea value={draft.prompt} onChange={(event) => updateDraft({ prompt: event.target.value })} placeholder={`寫給他的要求，記得請他用 <${tag}> 標籤包起來`} />
                <button type="button" className="story-prompt-expand" onClick={() => setExpandedField("prompt")} aria-label="放大編輯要他怎麼寫"><Maximize2 size={14} /></button>
              </div>

              <div className="story-tail-field-head"><strong>顯示的樣子</strong><small>HTML</small></div>
              <div className="story-prompt-textarea-wrap">
                <textarea className="story-render-textarea" value={draft.renderHtml || ""} onChange={(event) => updateDraft({ renderHtml: event.target.value })} placeholder="HTML、CSS、JS；{{RAW}} 或 window.STORY_RAW 是他寫的原文" spellCheck={false} />
                <button type="button" className="story-prompt-expand" onClick={() => setExpandedField("render")} aria-label="放大編輯顯示的樣子"><Maximize2 size={14} /></button>
              </div>

              <div className="story-settings-preview">
                <div className="story-tail-preview-head"><span><strong>預覽</strong><small>下面的例子可以改</small></span><button type="button" onClick={() => setPreviewHtml(draft.renderHtml || "")} aria-label="執行預覽" title="執行預覽"><Play size={15} /></button></div>
                <textarea value={draft.preview} onChange={(event) => updateDraft({ preview: event.target.value })} placeholder="在這裡編輯預覽內容" />
                {previewHtml.trim() ? <div className="story-tail-preview-frame"><CustomStatusFrame key={`${draft.id}:${previewHtml}:${draft.preview}`} html={previewHtml} raw={draft.preview} kind={tag === "story_theater" ? "theater" : "status"} title={`${label}預覽`} /></div> : <div className="story-tail-preview-empty">寫好顯示的樣子，按播放看預覽</div>}
              </div>
            </div>

            <footer className="story-tail-editor-footer">
              <button type="button" onClick={closeEditor}>取消</button>
              <button type="button" className="story-tail-editor-save" onClick={() => { onChange(draftSchemes, draft.id); closeEditor(); }}>儲存並啟用</button>
            </footer>

            {expandedField ? <TextExpandModal
              title={`${draft.name || label} · ${expandedField === "prompt" ? "要他怎麼寫" : "顯示的樣子"}`}
              value={expandedField === "prompt" ? draft.prompt : draft.renderHtml || ""}
              onChange={(value) => updateDraft(expandedField === "prompt" ? { prompt: value } : { renderHtml: value })}
              placeholder={expandedField === "prompt" ? `請他用 <${tag}> 標籤包起來` : "HTML、CSS、JS；window.STORY_RAW 是他寫的原文"}
              onClose={() => setExpandedField(null)}
            /> : null}
          </section>
        </div>
      ) : null}
    </div>
  );
}

function QuickOptionsEditor({
  options,
  onChange,
}: {
  options: string[];
  onChange: (options: string[]) => void;
}) {
  const updateOption = (index: number, value: string) => {
    onChange(options.map((item, i) => (i === index ? value : item)));
  };
  const removeOption = (index: number) => {
    onChange(options.filter((_, i) => i !== index));
  };

  return (
    <div className="story-quick-options-editor">
      <div className="story-settings-subhead">
        <strong>快捷選項</strong>
        <button className="story-settings-mini-add" type="button" onClick={() => onChange([...options, ""])}><PlusIcon width={16} />增加</button>
      </div>
      <div className="story-quick-options">
        {options.map((option, index) => (
          <div key={index} className="story-quick-option-item">
            <input
              value={option}
              maxLength={16}
              placeholder="符號或短語"
              onChange={(event) => updateOption(index, event.target.value)}
            />
            <button
              type="button"
              aria-label="刪除快捷選項"
              disabled={options.length <= 1}
              onClick={() => removeOption(index)}
            >
              <TrashIcon width={16} />
            </button>
          </div>
        ))}
        {!options.length ? <p className="story-settings-empty">還沒有，按「增加」加一個。</p> : null}
      </div>
      <p className="story-settings-note">空著的不會顯示。全部刪掉的話，會改用原本的 “” 「」 ，？ ……。</p>
    </div>
  );
}

/** 點進內頁、桌布、頁面樣式時記住這一頁捲到哪，退回來停在原處；用過一次就清掉 */
const leftSettingsAt = new Map<string, number>();
const leaveSettings = () => {
  const node = document.querySelector<HTMLElement>(".story-settings-scroll");
  if (node?.dataset.page) leftSettingsAt.set(node.dataset.page, node.scrollTop);
};
const returnToSettings = (node: HTMLElement | null) => {
  const at = node?.dataset.page && leftSettingsAt.get(node.dataset.page);
  if (!node || !at) return;
  node.scrollTop = at;
  leftSettingsAt.delete(node.dataset.page!);
};

export function StorySettingsPage(props: StorySettingsPageProps) {
  const normalized = useMemo(() => effectiveStorySettings(props.settings, props.schemeRepo), [props.settings, props.schemeRepo]);
  const repo = props.schemeRepo;
  // 方案定義 → 公用倉庫；啟用選擇 → 當前角色設定
  const patchRepo = (updates: Partial<StorySchemeRepository>) => {
    props.onSchemeRepoChange({ ...repo, ...updates });
  };
  const quickInputActive = repo.quickInputSchemes.find((item) => item.id === props.uiPrefs.activeQuickInputSchemeId) || repo.quickInputSchemes[0];
  const updateQuickInputScheme = (updates: Partial<StoryQuickInputScheme>) => {
    if (!quickInputActive) return;
    patchRepo({ quickInputSchemes: repo.quickInputSchemes.map((item) => item.id === quickInputActive.id ? { ...item, ...updates } : item) });
  };
  const view = props.view ?? "all";
  const [page, setPage] = useState<StorySettingsView>(view);
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const fontFileRef = useRef<HTMLInputElement | null>(null);
  const [fontUrlDraft, setFontUrlDraft] = useState(props.uiPrefs.customFontUrl || "");
  useEffect(() => {
    setFontUrlDraft(props.uiPrefs.customFontUrl || "");
  }, [props.activeSessionId, props.uiPrefs.customFontUrl]);
  const presetPrompts = useMemo(
    () => (props.boundPreset?.prompts || []).filter((item) => !item.marker && item.content?.trim()),
    [props.boundPreset],
  );
  // 只列劇情會送的；存著的選擇（含沒列出來的）不動
  const availablePrompts = useMemo(() => presetPrompts.filter((item) => promptFitsTags(item, STORY_TAGS)), [presetPrompts]);
  const selectedPromptIds = normalized.enabledPresetPromptIds ?? presetPrompts.filter((item) => item.enabled).map((item) => item.identifier);

  const pronouns = userPronouns(props.userGender);
  const patchSettings = (updates: Partial<StoryCharacterSettings>) => {
    // 沒選過文風的，改別的設定時不要順便替她選一個
    const chosen = props.settings.activeProseStyleSchemeId;
    props.onSettingsChange({ ...normalized, ...(chosen ? {} : { activeProseStyleSchemeId: undefined }), ...updates });
  };

  const readWallpaper = (file?: File) => {
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => props.onUiPrefsChange({ wallpaper: typeof reader.result === "string" ? reader.result : undefined });
    reader.readAsDataURL(file);
  };

  const fontPickRef = useRef(0);
  const readCustomFont = (file?: File) => {
    if (!file) return;
    const supported = /\.(?:ttf|otf|woff2?)$/i.test(file.name) || file.type.startsWith("font/") || file.type === "application/font-woff";
    if (!supported) {
      window.alert("請選擇 TTF、OTF、WOFF 或 WOFF2 字型檔案");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      window.alert("字型檔案不能超過 8MB，建議使用精簡後的 WOFF2 字型");
      return;
    }
    const pick = ++fontPickRef.current;
    const reader = new FileReader();
    reader.onerror = () => { if (pick === fontPickRef.current) window.alert("這個字型檔案讀不出來，換一個或再選一次"); };
    reader.onload = () => {
      // 只認最後選的那個；只改字型這幾格，讀的時候改過的其他設定不蓋回去
      if (typeof reader.result !== "string" || pick !== fontPickRef.current) return;
      setFontUrlDraft("");
      props.onUiPrefsChange({
        customFontDataUrl: reader.result,
        customFontUrl: undefined,
        customFontName: file.name,
      });
    };
    reader.readAsDataURL(file);
  };

  const applyCustomFontUrl = () => {
    const value = fontUrlDraft.trim();
    if (value && !/^https?:\/\//i.test(value)) {
      window.alert("請填寫以 http:// 或 https:// 開頭的字型網址");
      return;
    }
    fontPickRef.current += 1; // 還在讀的檔案不要了
    props.onUiPrefsChange({
      ...props.uiPrefs,
      customFontDataUrl: undefined,
      customFontUrl: value || undefined,
      customFontName: value ? "URL 字型" : undefined,
    });
  };

  if (wallpaperOpen) {
    return (
      <div className="story-settings-page story-wallpaper-page">
        <header className="story-settings-header">
          <button type="button" onClick={() => setWallpaperOpen(false)} aria-label="返回閱讀和語音"><ChevronLeftIcon width={21} /></button>
          <strong>背景桌布</strong><span />
        </header>
        <main className="story-wallpaper-main">
          <div className="story-wallpaper-preview" style={props.uiPrefs.wallpaper ? { backgroundImage: `url(${props.uiPrefs.wallpaper})` } : undefined}>
            {!props.uiPrefs.wallpaper ? <><PhotoIcon width={30} /><span>目前未設定劇情桌布</span></> : null}
          </div>
          <input ref={fileRef} hidden type="file" accept="image/*" onChange={(event) => readWallpaper(event.target.files?.[0])} />
          <button className="story-settings-primary" type="button" onClick={() => fileRef.current?.click()}>從手機相簿選擇</button>
          {props.uiPrefs.wallpaper ? <button className="story-settings-danger" type="button" onClick={() => props.onUiPrefsChange({ ...props.uiPrefs, wallpaper: undefined })}>清除目前桌布</button> : null}
          <p>只用在目前的劇情，不影響聊天、桌面和其他角色。</p>
        </main>
      </div>
    );
  }

  const inside = STORY_SETTINGS_PAGES.find((item) => item.id === page);
  const goTo = (next: StorySettingsPageId) => { leaveSettings(); leftSettingsAt.delete(next); setPage(next); };
  const nameOf = (schemes: { id: string; name: string }[], id?: string) => (schemes.find((item) => item.id === id) || schemes[0])?.name || "沒有";
  const onOff = (on?: boolean) => (on ? "開" : "關");
  const entryCount = (normalized.customPromptEntries || []).filter((item) => item.enabled).length;
  const summary: Record<StorySettingsPageId, string> = {
    writing: [nameOf(proseSchemesFor(normalized, repo.proseStyleSchemes).map(item => ({ id: item.id, name: storyProseShown(item).label })), normalized.activeProseStyleSchemeId), `${normalized.minChars ?? 800} 到 ${normalized.maxChars ?? 1500} 字`, { second: `寫「${pronouns.second}」`, third: "寫「TA」", username: pronouns.third ? `寫名字和「${pronouns.third}」` : "寫名字" }[normalized.userPerspective ?? "username"]].join("・"),
    reading: [props.uiPrefs.customFontDataUrl || props.uiPrefs.customFontUrl ? "自己的字型" : "原本的字型", props.uiPrefs.wallpaper ? "有桌布" : "沒有桌布", `自動閱讀${onOff(props.uiPrefs.autoReadingEnabled)}`, `語音${onOff(props.uiPrefs.voiceEnabled)}`].join("・"),
    input: [`快捷輸入${onOff(props.uiPrefs.quickInputEnabled)}`, `小手機${onOff(normalized.floatingPhoneEnabled)}`].join("・"),
    tail: [nameOf(repo.statusSchemes, normalized.activeStatusSchemeId), nameOf(repo.theaterSchemes, normalized.activeTheaterSchemeId)].join("・"),
    advanced: [entryCount ? `${entryCount} 條專屬條目` : "沒有專屬條目", props.boundPreset?.name || "還沒選大預設"].join("・"),
  };

  if (view === "catalog") {
    return (
      <StoryPaginationManager
        onClose={props.onClose}
        onShelf={props.onShelf}
        characters={props.characters}
        activeCharacterId={props.activeCharacterId}
        activeGroupId={props.activeGroupId}
        groups={props.groups}
        sessions={props.ownerSessions}
        activeSessionId={props.activeSessionId}
        userName={props.userName}
        onGroupRename={props.onGroupRename}
        onGroupDelete={props.onGroupDelete}
        onSessionSelect={(sessionId) => { props.onSessionSelect(sessionId); props.onClose(); }}
        onBranchCreate={props.onBranchCreate}
        onBranchDelete={props.onBranchDelete}
        onSessionUpdate={props.onSessionUpdate}
        onExportSession={props.onExportSession}
        onExportAll={props.onExportAll}
      />
    );
  }

  return (
    <div className="story-settings-page">
      <header className="story-settings-header">
        <button type="button" onClick={inside ? () => setPage("all") : props.onClose} aria-label={inside ? "返回劇情設定" : "返回劇情"}><ChevronLeftIcon width={21} /></button>
        <strong>{inside?.title ?? "劇情設定"}</strong>
        <span />
      </header>
      <main className="story-settings-scroll" key={page} data-page={page} ref={returnToSettings}>
        {page === "all" ? STORY_SETTINGS_PAGES.map((item) => (
          <button key={item.id} type="button" className="story-settings-row-button story-settings-entry" onClick={() => goTo(item.id)}>
            <span><strong>{item.title}</strong><small>{summary[item.id]}</small></span><ChevronLeftIcon width={17} style={{ transform: "rotate(180deg)" }} />
          </button>
        )) : null}

        {page === "writing" ? <>
        <SettingCard title="預設和額外要求">
          <label className="story-settings-field"><span>預設名稱</span><input value={normalized.presetName} onChange={(event) => patchSettings({ presetName: event.target.value })} /></label>
          <label className="story-settings-field"><span>額外要求</span><textarea value={normalized.extraPrompt || ""} onChange={(event) => patchSettings({ extraPrompt: event.target.value })} placeholder="想要他怎麼寫，只用在目前的劇情" /></label>
        </SettingCard>
        <SettingCard title="文風、人稱、字數" hint="預設裡也寫了字數或文風的話，留一邊就好">
          <div className="story-number-grid">
            <CharLimitInput label="最少字數" value={normalized.minChars ?? 800} onCommit={(minChars) => patchSettings({ minChars })} />
            <CharLimitInput label="最多字數" value={normalized.maxChars ?? 1500} onCommit={(maxChars) => patchSettings({ maxChars })} />
          </div>
          <label className="story-settings-field"><span>使用者人稱</span><select value={normalized.userPerspective} onChange={(event) => patchSettings({ userPerspective: event.target.value as StoryCharacterSettings["userPerspective"] })}><option value="username">{pronouns.third ? `寫名字和「${pronouns.third}」` : "寫名字"}</option><option value="third">寫「TA」</option><option value="second">寫「{pronouns.second}」</option></select></label>
          <ProseStyleEditor schemes={proseSchemesFor(normalized, repo.proseStyleSchemes)} activeId={normalized.activeProseStyleSchemeId!} onChange={(proseStyleSchemes, activeProseStyleSchemeId) => { patchRepo({ proseStyleSchemes }); patchSettings({ activeProseStyleSchemeId }); }} />
        </SettingCard>
        <SettingCard>
          <ToggleRow title="顯示會劇透的內容" detail="關掉後，故事檔案裡「他以為的」、還沒解開的事和秘密都會藏起來" checked={!props.hideSpoilers} onChange={(value) => props.onHideSpoilersChange(!value)} />
        </SettingCard>
        </> : null}

        {page === "reading" ? <>
        <SettingCard title="字型" hint="只用在目前的劇情">
          <input
            ref={fontFileRef}
            hidden
            type="file"
            accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
            onChange={(event) => {
              readCustomFont(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <button className="story-font-upload-button" type="button" onClick={() => fontFileRef.current?.click()}>
            <span><strong>上傳字型檔案</strong><small>{props.uiPrefs.customFontDataUrl ? `${props.uiPrefs.customFontName || "已上傳字型"} · 使用中` : "支援 TTF / OTF / WOFF / WOFF2，最大 8MB"}</small></span>
            <Upload size={16} />
          </button>
          <label className="story-settings-field">
            <span>字型網址</span>
            <input value={fontUrlDraft} onChange={(event) => setFontUrlDraft(event.target.value)} placeholder="https://example.com/font.woff2" />
          </label>
          <div className="story-font-actions">
            <button type="button" className="story-font-apply" onClick={applyCustomFontUrl} disabled={fontUrlDraft.trim() === (props.uiPrefs.customFontUrl || "")}>{fontUrlDraft.trim() && fontUrlDraft.trim() === props.uiPrefs.customFontUrl ? "已套用" : "套用字型網址"}</button>
            {(props.uiPrefs.customFontDataUrl || props.uiPrefs.customFontUrl) ? (
              <button type="button" className="story-font-reset" onClick={() => {
                fontPickRef.current += 1; // 還在讀的檔案不要了
                setFontUrlDraft("");
                props.onUiPrefsChange({ ...props.uiPrefs, customFontDataUrl: undefined, customFontUrl: undefined, customFontName: undefined });
              }}>恢復預設字型</button>
            ) : null}
          </div>
          <p className="story-settings-note">網址要直接連到字型檔。有些網站不讓別的地方用，這時會照原本的字型顯示。</p>
        </SettingCard>
        <SettingCard>
          <button className="story-settings-row-button" type="button" onClick={() => { leaveSettings(); setWallpaperOpen(true); }}><span><strong>背景桌布</strong><small>{props.uiPrefs.wallpaper ? "已設定，只用在目前的劇情" : "未設定"}</small></span><ChevronLeftIcon width={17} style={{ transform: "rotate(180deg)" }} /></button>
        </SettingCard>
        <SettingCard>
          <ToggleRow title="自動閱讀" detail="打開後，書頁下面會多一顆「自動」，畫面自己慢慢往下捲" checked={Boolean(props.uiPrefs.autoReadingEnabled)} onChange={(value) => props.onUiPrefsChange({ ...props.uiPrefs, autoReadingEnabled: value })} />
          {props.uiPrefs.autoReadingEnabled ? (
            <label className="story-auto-reading-speed">
              <span><strong>閱讀速度</strong><small>每秒約 {((props.uiPrefs.autoReadingSpeed ?? 36) / 27.6).toFixed(1)} 行</small></span>
              <input
                type="range"
                min={12}
                max={120}
                step={4}
                value={props.uiPrefs.autoReadingSpeed ?? 36}
                style={{ "--story-range": ((props.uiPrefs.autoReadingSpeed ?? 36) - 12) / 108 } as CSSProperties}
                onChange={(event) => props.onUiPrefsChange({ ...props.uiPrefs, autoReadingSpeed: Number(event.target.value) })}
              />
              <div><small>慢</small><small>快</small></div>
            </label>
          ) : null}
        </SettingCard>
        <SettingCard>
          <ToggleRow title="語音" detail="用這位角色綁定在劇情的語音，不會自己念出來" checked={Boolean(props.uiPrefs.voiceEnabled)} onChange={(value) => props.onUiPrefsChange({ ...props.uiPrefs, voiceEnabled: value })} />
          {props.activeGroupId ? <p className="story-settings-note">多人劇情只會用一種聲音，多半是第一位角色的。</p> : null}
          <p className="story-settings-note">按書頁下面的「朗讀」，一次念一句；每句對白後面的小按鈕也能單獨念。</p>
        </SettingCard>
        </> : null}

        {page === "input" ? <>
        <SettingCard>
          <ToggleRow
            title="快捷輸入"
            detail="打開後，「續寫」旁邊會多一顆「輸入」，點一下就把常用的符號或短句放進輸入框"
            checked={Boolean(props.uiPrefs.quickInputEnabled)}
            onChange={(value) => props.onUiPrefsChange({ ...props.uiPrefs, quickInputEnabled: value })}
          />
          {props.uiPrefs.quickInputEnabled && quickInputActive ? (
            <>
              <div className="story-settings-label-row"><label>輸入方案</label><span>所有角色共用，各自選一套</span></div>
              <div className="story-settings-inline">
                <select value={quickInputActive.id} onChange={(event) => props.onUiPrefsChange({ ...props.uiPrefs, activeQuickInputSchemeId: event.target.value })}>
                  {repo.quickInputSchemes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
                <button type="button" aria-label="新增快捷輸入方案" onClick={() => {
                  const id = `quick-${Date.now()}`;
                  patchRepo({ quickInputSchemes: [...repo.quickInputSchemes, { id, name: `輸入方案 ${repo.quickInputSchemes.length + 1}`, options: [...STORY_DEFAULT_QUICK_INPUT_OPTIONS], cursor: "middle" as const }] });
                  props.onUiPrefsChange({ ...props.uiPrefs, activeQuickInputSchemeId: id });
                }}><PlusIcon width={16} /></button>
                <button type="button" aria-label="刪除快捷輸入方案" disabled={repo.quickInputSchemes.length <= 1} onClick={() => {
                  if (repo.quickInputSchemes.length <= 1) return;
                  if (!window.confirm(`刪除輸入方案「${quickInputActive.name}」？所有角色都會少掉這套，無法復原。`)) return;
                  const next = repo.quickInputSchemes.filter((item) => item.id !== quickInputActive.id);
                  patchRepo({ quickInputSchemes: next });
                  props.onUiPrefsChange({ ...props.uiPrefs, activeQuickInputSchemeId: next[0].id });
                }}><TrashIcon width={16} /></button>
              </div>
              <div className="story-quick-cursor-row">
                <span className="story-quick-cursor-label">插入後游標位置</span>
                <div className="story-quick-cursor-options" role="radiogroup" aria-label="插入後游標位置">
                  {([["left", "選項左邊"], ["middle", "選項中間"], ["right", "選項右邊"]] as const).map(([value, label]) => {
                    const active = (quickInputActive.cursor ?? "middle") === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        data-active={active ? "true" : undefined}
                        onClick={() => updateQuickInputScheme({ cursor: value })}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <QuickOptionsEditor
                options={quickInputActive.options}
                onChange={(options) => updateQuickInputScheme({ options })}
              />
              <p className="story-settings-note">成對的引號選「選項中間」，游標會停在引號裡面。</p>
            </>
          ) : null}
        </SettingCard>
        <SettingCard>
          <ToggleRow title="小手機" detail="打開後，書頁右邊會有一顆小手機，可以看和他的聊天" checked={Boolean(normalized.floatingPhoneEnabled)} onChange={(value) => patchSettings({ floatingPhoneEnabled: value })} />
          <ToggleRow title="聊天接進劇情" detail="寫劇情時，讓他知道你們最近聊了什麼" checked={Boolean(normalized.floatingPhoneInContext)} onChange={(value) => patchSettings({ floatingPhoneInContext: value })} />
        </SettingCard>
        </> : null}

        {page === "tail" ? <>
        <SettingCard>
          <SchemeEditor label="狀態列" schemes={repo.statusSchemes} activeId={normalized.activeStatusSchemeId!} tag="story_status" contextNote="他會讀到" onChange={(schemes, activeStatusSchemeId) => { patchRepo({ statusSchemes: schemes }); patchSettings({ activeStatusSchemeId }); }} />
          <SchemeEditor label="小劇場" schemes={repo.theaterSchemes} activeId={normalized.activeTheaterSchemeId!} tag="story_theater" contextNote="平常不給他讀" onChange={(schemes, activeTheaterSchemeId) => { patchRepo({ theaterSchemes: schemes }); patchSettings({ activeTheaterSchemeId }); }} />
        </SettingCard>
        </> : null}

        {page === "advanced" ? <>
        <SettingCard>
          <button className="story-settings-row-button" type="button" onClick={() => { leaveSettings(); props.onOpenCss(); }}><span><strong>頁面樣式</strong><small>書頁配色和 CSS</small></span><ChevronLeftIcon width={17} style={{ transform: "rotate(180deg)" }} /></button>
          <button className="story-settings-row-button" type="button" onClick={props.onRebuildCache}><span><strong>重新整理劇情顯示</strong><small>改過狀態列、小劇場或標籤後按一下</small></span><ChevronLeftIcon width={17} style={{ transform: "rotate(180deg)" }} /></button>
        </SettingCard>
        <SettingCard title="專屬條目" hint="只用在目前的劇情" action={<button className="story-settings-mini-add" type="button" onClick={() => patchSettings({ customPromptEntries: [...(normalized.customPromptEntries || []), { id: `story-entry-${Date.now()}`, name: `新條目 ${(normalized.customPromptEntries?.length || 0) + 1}`, content: "", enabled: true }] })}><PlusIcon width={14} />增加</button>}>
          <div className="story-custom-entry-list">
            {(normalized.customPromptEntries || []).map((entry) => (
              <div key={entry.id}>
                <label className="story-custom-entry-title"><input type="checkbox" checked={entry.enabled} onChange={(event) => patchSettings({ customPromptEntries: normalized.customPromptEntries!.map((item) => item.id === entry.id ? { ...item, enabled: event.target.checked } : item) })} /><input value={entry.name} onChange={(event) => patchSettings({ customPromptEntries: normalized.customPromptEntries!.map((item) => item.id === entry.id ? { ...item, name: event.target.value } : item) })} /><button type="button" onClick={() => patchSettings({ customPromptEntries: normalized.customPromptEntries!.filter((item) => item.id !== entry.id) })}><TrashIcon width={16} /></button></label>
                <textarea value={entry.content} onChange={(event) => patchSettings({ customPromptEntries: normalized.customPromptEntries!.map((item) => item.id === entry.id ? { ...item, content: event.target.value } : item) })} placeholder="這一條要寫給他的話" />
              </div>
            ))}
            {!normalized.customPromptEntries?.length ? <p className="story-settings-empty">還沒有。</p> : null}
          </div>
        </SettingCard>
        <SettingCard title="大預設的條目" hint={props.boundPreset?.name || "還沒選大預設"}>
          {availablePrompts.length ? (
            <div className="story-preset-prompt-list">
              {availablePrompts.map((prompt) => (
                <label key={prompt.identifier}>
                  <input type="checkbox" checked={selectedPromptIds.includes(prompt.identifier)} onChange={(event) => {
                    const next = event.target.checked ? [...selectedPromptIds, prompt.identifier] : selectedPromptIds.filter((id) => id !== prompt.identifier);
                    patchSettings({ enabledPresetPromptIds: Array.from(new Set(next)) });
                  }} />
                  <span><strong>{currentPresetName(prompt.name) || prompt.identifier}</strong></span>
                </label>
              ))}
            </div>
          ) : <p className="story-settings-empty">到「API 套用規則」給劇情選一組預設，這裡就能挑要用哪幾條。</p>}
        </SettingCard>
        <SettingCard title="標籤" hint="用逗號分開">
          <label className="story-settings-field"><span>收起來的標籤</span><input value={props.foldTags} onChange={(event) => props.onTagsChange(event.target.value, props.contextExcludedTags)} placeholder="think,thinking,story_status,story_theater" /></label>
          <label className="story-settings-field"><span>不送給他看的標籤</span><input value={props.contextExcludedTags} onChange={(event) => props.onTagsChange(props.foldTags, event.target.value)} placeholder="think,thinking,story_theater" /></label>
        </SettingCard>
        </> : null}
      </main>
    </div>
  );
}
