"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Brain, Filter, MoreHorizontal, Sparkles } from "lucide-react";
import { MemoryBankPage, type MemoryTab } from "./memory/memory-bank-page";
import { VnAssetPage } from "./vn/vn-asset-page";
import { loadCharacters } from "@/lib/character-storage";
import { subscribeCharacterView, visibleCharacters } from "@/lib/character-view";
import { loadMemoryEntries } from "@/lib/memory-storage";
import { memoryShortDateRange } from "@/lib/memory-date-edit";
import { compareTime } from "@/lib/time-order";
import { PageShell } from "./ui/page-shell";
import { FeaturedCard, type FeaturedCardItem } from "./ui/card-grid";


export type ResourceSubPage = "main" | "memory" | "vn_assets";
type MemoryView = "list" | "detail" | "settings";

const RESOURCE_MENU: Omit<FeaturedCardItem, "onClick">[] = [
    {
        id: "memory",
        icon: Brain,
        label: "記憶庫",
        desc: "角色記憶檔案",
        iconColor: "var(--c-icon-active)",
    },
    {
        id: "vn_assets",
        icon: Sparkles,
        label: "漫卷資源",
        desc: "場景與角色立繪",
        iconColor: "var(--c-icon-active)",
    },
];

type RecentEntry = { id: string; characterId: string; content: string; date: string; day: string; tab: MemoryTab };

/** 切回前景的重讀最短間隔；在這段時間內再切回來就延後一次做，不丟掉 */
const RESUME_REREAD_MS = 3000;

const recentRoster = () => visibleCharacters("resources", loadCharacters());

function RecentMemories({ onOpen, onNotice }: { onOpen: (id: string, tab: MemoryTab) => void; onNotice?: (msg: string) => void }) {
    const [data, setData] = useState<{ items: RecentEntry[]; unread: boolean } | null>(null);
    /** 畫面上可以出現的角色：改名、隱藏、刪除不用等重讀就生效 */
    const [people, setPeople] = useState<ReturnType<typeof recentRoster>>([]);
    const rosterChangedRef = useRef<() => void>(() => {});
    useEffect(() => {
        let closed = false;
        let running = false;
        let again = false;
        let readIds = "";
        let resumedAt = 0;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const idsOf = (list: ReturnType<typeof recentRoster>) => JSON.stringify(list.map(c => c.id));

        async function readRecent() {
            // 只讀本機已存的記憶。逐位讀取，避免同時載入所有角色的向量。
            const recent: RecentEntry[] = [];
            const roster = recentRoster();
            readIds = idsOf(roster);
            let unread = false;
            for (const character of roster) {
                if (closed) return;
                let entries: Awaited<ReturnType<typeof loadMemoryEntries>>;
                try { entries = await loadMemoryEntries(character.id, { strict: true }); }
                catch { unread = true; continue; }
                for (const entry of entries.filter(e => e.type !== "cognition" && e.content.trim()).slice(-5)) {
                    recent.push({ id: entry.id, characterId: character.id, content: entry.content, date: entry.createdAt, day: memoryShortDateRange(entry), tab: entry.type === "core" ? "core" : "long" });
                }
                recent.sort((a, b) => compareTime(b.date, a.date));
                recent.length = Math.min(5, recent.length);
            }
            if (closed) return;
            setPeople(recentRoster());
            setData({ items: recent, unread });
        }
        // 同一時間只跑一輪；讀到一半又有變動，讀完再讀一次
        async function refresh() {
            if (running) { again = true; return; }
            running = true;
            do {
                again = false;
                try { await readRecent(); }
                catch { if (!closed) setData({ items: [], unread: true }); }
            } while (again && !closed);
            running = false;
        }
        const rosterChanged = () => {
            const roster = recentRoster();
            setPeople(roster);
            // 只有看得到的人變了才重讀；改名之類只換畫面上的名字
            if (idsOf(roster) !== readIds) void refresh();
        };
        const resume = () => {
            if (document.visibilityState === "hidden" || timer !== undefined) return;
            timer = setTimeout(() => {
                timer = undefined;
                resumedAt = Date.now();
                setPeople(recentRoster());
                void refresh();
            }, Math.max(100, resumedAt + RESUME_REREAD_MS - Date.now()));
        };
        rosterChangedRef.current = rosterChanged;
        window.addEventListener("characters-updated", rosterChanged);
        window.addEventListener("focus", resume);
        window.addEventListener("pageshow", resume);
        document.addEventListener("visibilitychange", resume);
        const unsubscribeView = subscribeCharacterView(rosterChanged);
        void refresh();
        return () => {
            closed = true;
            clearTimeout(timer);
            window.removeEventListener("characters-updated", rosterChanged);
            window.removeEventListener("focus", resume);
            window.removeEventListener("pageshow", resume);
            document.removeEventListener("visibilitychange", resume);
            unsubscribeView();
        };
    }, []);

    const names = new Map(people.map(c => [c.id, c.name]));
    const items = data?.items.filter(item => names.has(item.characterId)) ?? [];
    const open = (item: RecentEntry) => {
        // 按下去那一刻再查一次：角色可能已經在別處刪掉或隱藏
        if (recentRoster().some(c => c.id === item.characterId)) { onOpen(item.characterId, item.tab); return; }
        onNotice?.(loadCharacters().some(c => c.id === item.characterId) ? "這位角色已經在設定中隱藏" : "這位角色已經不在了");
        rosterChangedRef.current();
    };

    return (
        <section className="resource-recent">
            <h3 className="settings-menu-section-title">最近的記憶</h3>
            <div className="resource-glass">
                {!data ? <p role="status">正在讀取記憶…</p>
                    : !items.length ? <p>{data.unread ? "暫時讀不到記憶，請稍後再試。" : "還沒有記憶。整理過的長期與核心記憶會出現在這裡。"}</p>
                    : <>
                        {items.map(item => (
                            <button key={item.id} type="button" onClick={() => open(item)}>
                                {/* 超長的名字要能斷行，日期才不會被推出畫面 */}
                                <strong style={{ overflowWrap: "anywhere" }}>{names.get(item.characterId)}</strong>
                                <time>{item.day}</time>
                                <span>{item.content}</span>
                            </button>
                        ))}
                        {data.unread ? <p>有些記憶暫時讀不到，請稍後再試。</p> : null}
                    </>}
            </div>
        </section>
    );
}

export function PhoneResourcesApp({ onClose, onNotice, initialPage, onBackFromVnAssets }: { onClose: () => void; onNotice?: (msg: string) => void; initialPage?: ResourceSubPage; onBackFromVnAssets?: () => void }) {
    const [currentPage, setCurrentPage] = useState<ResourceSubPage>(initialPage ?? "main");
    const [memoryView, setMemoryView] = useState<MemoryView>("list");
    const [prevMemoryView, setPrevMemoryView] = useState<MemoryView>("list");
    const [memoryCharId, setMemoryCharId] = useState<string>("");
    const [memoryCharName, setMemoryCharName] = useState<string>("");
    /** 從首頁「最近的記憶」直接進某位角色：返回要回首頁，不是沒去過的記憶庫清單 */
    const [memoryFromMain, setMemoryFromMain] = useState(false);
    const [memoryOpenTab, setMemoryOpenTab] = useState<MemoryTab>("short");
    const [memoryFilterOpen, setMemoryFilterOpen] = useState(false);
    const [memoryFilterState, setMemoryFilterState] = useState({ visible: false, activeCount: 0 });

    const handleMemoryFilterOpenChange = useCallback((open: boolean) => {
        setMemoryFilterOpen(open);
    }, []);

    const handleMemoryFilterStateChange = useCallback((state: { visible: boolean; activeCount: number }) => {
        setMemoryFilterState(state);
    }, []);

    useEffect(() => {
        if (initialPage) setCurrentPage(initialPage);
    }, [initialPage]);

    const [memorySettingsTitle, setMemorySettingsTitle] = useState("記憶設定");
    const memoryBackRef = useRef<(() => void) | null>(null);
    const handleBack = () => {
        if (currentPage === "memory" && (memoryView === "detail" || memoryView === "settings") && memoryBackRef.current) { memoryBackRef.current(); return; }
        setMemoryFilterOpen(false);
        if (currentPage === "memory") {
            if (memoryView === "settings") {
                setMemoryView(prevMemoryView);
            } else if (memoryView === "detail" && !memoryFromMain) {
                setMemoryView("list");
                // 回到清單就不再指定是誰的（清單上的「更多」開的是共用設定）
                setMemoryCharId("");
                setMemoryCharName("");
            } else {
                setCurrentPage("main");
                setMemoryFromMain(false);
                setMemoryOpenTab("short");
                setMemoryView("list");
                setMemoryCharId("");
                setMemoryCharName("");
            }
        } else if (currentPage === "vn_assets") {
            if (onBackFromVnAssets) onBackFromVnAssets();
            else setCurrentPage("main");
        } else if (currentPage !== "main") {
            setCurrentPage("main");
        } else {
            onClose();
        }
    };

    const handleSelectChar = (charId: string) => {
        const chars = loadCharacters();
        const char = chars.find(c => c.id === charId);
        setMemoryCharId(charId);
        setMemoryCharName(char?.name ?? "");
        setMemoryView("detail");
    };

    const title = currentPage === "main" ? "資源庫"
        : currentPage === "memory"
            ? (memoryView === "settings" ? memorySettingsTitle
                : memoryView === "detail" ? (memoryCharName || "記憶詳情")
                    : "記憶庫")
            : currentPage === "vn_assets" ? "漫卷資源"
                : "資源庫";

    const showSettingsIcon = currentPage === "memory" && memoryView !== "settings";
    const showMemoryFilterIcon = currentPage === "memory" && memoryView === "detail" && memoryFilterState.visible;

    return (
        <PageShell
            title={title}
            onBack={handleBack}
            className={currentPage === "memory" && memoryView === "detail" ? "mem-detail" : currentPage === "vn_assets" ? "vna-host" : undefined}
            rightAction={showSettingsIcon ? (
                <div className="memory-header-actions">
                    {showMemoryFilterIcon ? (
                        <button
                            onClick={() => setMemoryFilterOpen(true)}
                            className="page-back-btn memory-header-filter-btn"
                            type="button"
                            aria-label="篩選記憶來源"
                            title="篩選記憶來源"
                        >
                            <Filter size={20} strokeWidth={1.6} />
                            {memoryFilterState.activeCount > 0 ? (
                                <span className="memory-header-filter-badge">{memoryFilterState.activeCount}</span>
                            ) : null}
                        </button>
                    ) : null}
                    <button
                        onClick={() => { setMemoryFilterOpen(false); setPrevMemoryView(memoryView); setMemoryView("settings"); }}
                        className="page-back-btn"
                        type="button"
                        aria-label="更多"
                    >
                        <MoreHorizontal size={22} strokeWidth={1.5} />
                    </button>
                </div>
            ) : undefined}
        >
            <div
                className="flex-1 relative"
                style={{
                    overflowY: currentPage === "memory" && memoryView === "detail" ? "hidden" : "auto"
                }}
            >
                {currentPage === "main" && (
                    <div className="page-menu resources-main-menu">
                        <div>
                            <h3 className="settings-menu-section-title">資源</h3>
                            <div className="resource-glass">
                                {RESOURCE_MENU.map((item) => (
                                    <FeaturedCard
                                        key={item.id}
                                        item={{
                                            ...item,
                                            onClick: () => setCurrentPage(item.id === "vn_assets" ? "vn_assets" : "memory"),
                                        }}
                                    />
                                ))}
                            </div>
                        </div>
                        <RecentMemories onNotice={onNotice} onOpen={(id, tab) => { handleSelectChar(id); setMemoryOpenTab(tab); setMemoryFromMain(true); setCurrentPage("memory"); }} />
                    </div>
                )}

                {currentPage === "vn_assets" && (
                    <VnAssetPage onNotice={onNotice} />
                )}

                {currentPage === "memory" && (
                    <MemoryBankPage
                        backRef={memoryBackRef}
                        view={memoryView}
                        selectedCharId={memoryCharId}
                        openTab={memoryOpenTab}
                        onSelectChar={handleSelectChar}
                        onNotice={onNotice}
                        onSettingsTitle={setMemorySettingsTitle}
                        filterOpen={memoryFilterOpen}
                        onFilterOpenChange={handleMemoryFilterOpenChange}
                        onFilterStateChange={handleMemoryFilterStateChange}
                    />
                )}
            </div>
        </PageShell>
    );
}
