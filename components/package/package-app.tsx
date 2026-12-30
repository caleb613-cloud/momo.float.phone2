// components/package/package-app.tsx — 包裹追蹤 App（只做查詢，不下單）。
// 使用者從淘寶 / 蝦皮 App 複製「物流單號」貼進來（訂單編號查不到物流），
// 以自己填的免費 Ship24 金鑰查詢（每月 10 件）；Ship24 查不到的再用
// 17TRACK 金鑰補查（新帳號一次性 200 個單號）。跨境包裹可再填一組
// 台灣最後一哩單號。所有狀態都來自官方 API 回傳，不編造事件；
// 畫面永遠標示「上次查詢」時間，不把舊快照當成即時狀態。
"use client";

import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ChevronRight, ExternalLink, Plus, RotateCw } from "lucide-react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { PageShell } from "@/components/ui/page-shell";
import {
  PACKAGE_PARCELS_KEY,
  PARCELS_CHANGED_EVENT,
  changeParcels,
  createPackageId,
  isFullyDelivered,
  isPlausibleTrackingNumber,
  latestSnapshot,
  loadPackageApiKeys,
  loadParcels,
  normalizeTrackingNumber,
  parcelNumbers,
  patchParcel,
  savePackageApiKeys,
  snapshotOf,
  type PackageApiKeys,
  type PackageParcel,
  type PackagePlatform,
  type PackageProvider,
  type PackageStatus,
  type PackageTrackingSnapshot,
} from "@/lib/package-storage";
import { GenerationBusyError, isGenerationRunning, runGenerationOnce, subscribeGenerationRuns } from "@/lib/generation-runs";
import { kvReload } from "@/lib/kv-db";
import {
  PACKAGE_KEY_MAX,
  PACKAGE_PLATFORM_LABELS,
  PACKAGE_PROVIDER_LABELS,
  PACKAGE_PROVIDER_NOTES,
  PACKAGE_STATUS_LABELS,
  defaultProvider,
  providerTrackingUrl,
  trackParcel,
} from "@/lib/package-tracking";

/** 查詢放在畫面外面跑：離開再回來還看得到「查詢中」，同一個單號不會同時查兩次（額度有限）。 */
const numberRunKey = (trackingNumber: string) => `package:${trackingNumber}`;
const REFRESH_ALL_KEY = "package:*";

type View = "home" | "all" | "detail" | "form" | "keys";
/** 可以回去的那幾頁 */
type Origin = "home" | "all" | "detail";
type Filter = "all" | "pickup" | "delivered" | "archived";

/** 一個單號查完的結果：gone 是查之前或等的時候，這個包裹刪了、單號改了 */
type NumberOutcome = "ok" | "failed" | "busy" | "nokey" | "gone";
const keyFor = (use: PackageProvider): string => {
  const keys = loadPackageApiKeys();
  return (use === "ship24" ? keys.ship24 : keys.track17).trim();
};

type FormDraft = {
  nickname: string;
  platform: PackagePlatform;
  trackingNumber: string;
  lastMileNumber: string;
  courierHint: string;
};

const EMPTY_DRAFT: FormDraft = {
  nickname: "",
  platform: "taobao",
  trackingNumber: "",
  lastMileNumber: "",
  courierHint: "",
};

const draftOf = (parcel: PackageParcel): FormDraft => ({
  nickname: parcel.nickname,
  platform: parcel.platform,
  trackingNumber: parcel.trackingNumber,
  lastMileNumber: parcel.lastMileNumber ?? "",
  courierHint: parcel.courierHint ?? "",
});

function formatTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("zh-TW", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** 今天、昨天直接寫出來，其他寫日期 */
function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const time = d.toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false });
  const dayStart = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((dayStart(now) - dayStart(d)) / 86_400_000);
  if (days === 0) return `今天 ${time}`;
  if (days === 1) return `昨天 ${time}`;
  const year = d.getFullYear() === now.getFullYear() ? "" : `${d.getFullYear()}/`;
  return `${year}${d.getMonth() + 1}/${d.getDate()} ${time}`;
}

function parcelName(parcel: PackageParcel): string {
  return parcel.nickname || `${PACKAGE_PLATFORM_LABELS[parcel.platform]}包裹`;
}

/** 越前面越需要處理；首頁大圖下放第一件 */
const CARE_ORDER: PackageStatus[] = [
  "pickup", "exception", "out_for_delivery", "in_transit", "not_found", "expired", "pending", "unknown", "delivered",
];

function byCare(a: PackageParcel, b: PackageParcel): number {
  const x = latestSnapshot(a);
  const y = latestSnapshot(b);
  return CARE_ORDER.indexOf(x?.status ?? "unknown") - CARE_ORDER.indexOf(y?.status ?? "unknown")
    || (y?.latestEvent?.time ?? b.createdAt).localeCompare(x?.latestEvent?.time ?? a.createdAt);
}

/** 快照只決定目前階段。自取與宅配共用第三格，異常或未知時不推測進度。
 *  still：從內頁回來時不重播點亮；查到新的狀態才會再點亮一次。 */
function ParcelProgress({ status, still = false }: { status: PackageStatus; still?: boolean }) {
  const [first] = useState(status);
  const steps: PackageStatus[] = ["pending", "in_transit", status === "pickup" ? "pickup" : "out_for_delivery", "delivered"];
  const current = steps.indexOf(status);
  if (current < 0) return null;
  return (
    <ol className="pkg-progress" key={status} data-still={still && status === first ? "" : undefined} aria-label={`進度：${PACKAGE_STATUS_LABELS[status]}`}>
      {steps.map((step, index) => (
        <li key={step} data-step={index === current ? "current" : index < current ? "past" : "next"}
          aria-current={index === current ? "step" : undefined}>
          <span className="pkg-stop" />
          {index === 0 && current > 0 ? "已出貨" : PACKAGE_STATUS_LABELS[step]}
        </li>
      ))}
    </ol>
  );
}

/** 紙箱上那張空白標籤：印上這件包裹單號的末四碼。座標是底圖的像素，跟著紙箱一起縮放、一起動；
 *  斜的角度深淺各量各的，寫在 CSS。 */
function ParcelLabel({ trackingNumber }: { trackingNumber: string }) {
  let x = 0;
  const bars = [...trackingNumber.repeat(3)].slice(0, 24).map((ch, i) => {
    const code = ch.charCodeAt(0);
    const width = 2 + (code % 3) * 1.5;
    const bar = <rect key={i} x={x} width={width} height="40" />;
    x += width + 2 + ((code >> 2) % 3);
    return bar;
  });
  return (
    <svg className="pkg-label" viewBox="0 0 1290 2795" aria-hidden="true">
      <g className="pkg-label-bars"><g transform={`scale(${100 / x} 1)`}>{bars}</g></g>
      <text className="pkg-label-number">{trackingNumber.slice(-4)}</text>
    </svg>
  );
}

/** 打開 App 的進場只播一次；播完就拿掉，從內頁回首頁不重播 */
const ARRIVE_MS = 1500;

function focusDialog(node: HTMLElement | null) {
  node?.focus({ preventScroll: true });
}

export function PackageApp({ onClose }: { onClose: () => void }) {
  const [parcels, setParcels] = useState<PackageParcel[]>(() => loadParcels());
  const [keys, setKeys] = useState<PackageApiKeys>(() => loadPackageApiKeys());
  const [view, setView] = useState<View>("home");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<FormDraft>(EMPTY_DRAFT);
  const addDraftRef = useRef<FormDraft>(EMPTY_DRAFT);
  /** 改到一半的內容，一個包裹一份 */
  const editDraftsRef = useRef<Record<string, FormDraft>>({});
  /** 打開編輯時包裹原本的樣子：沒改過的欄位存的時候照最新的 */
  const editBasesRef = useRef<Record<string, FormDraft>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const refreshingAll = isGenerationRunning(REFRESH_ALL_KEY);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [keyDraft, setKeyDraft] = useState<PackageApiKeys>(() => loadPackageApiKeys());
  const [showShip24Key, setShowShip24Key] = useState(false);
  const [show17Key, setShow17Key] = useState(false);
  const [keysFrom, setKeysFrom] = useState<Origin>("home");
  const [detailFrom, setDetailFrom] = useState<"home" | "all">("home");
  const [formFrom, setFormFrom] = useState<Origin>("home");
  const [arriving, setArriving] = useState(true);
  const sceneRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const listTopRef = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setArriving(false), ARRIVE_MS);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  // 查詢中的狀態與查完的結果都在畫面外面；離開再回來、或查到一半又改了別的，都以存檔為準
  useEffect(() => {
    const reload = () => setParcels(loadParcels());
    const unsubscribe = subscribeGenerationRuns(redraw);
    window.addEventListener(PARCELS_CHANGED_EVENT, reload);
    // 別的分頁可能加過、刪過：切回來時讀最新的
    const onShow = () => { if (!document.hidden) void kvReload(PACKAGE_PARCELS_KEY).then(reload); };
    document.addEventListener("visibilitychange", onShow);
    reload();
    return () => {
      unsubscribe();
      window.removeEventListener(PARCELS_CHANGED_EVENT, reload);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, []);

  const activeParcels = useMemo(
    () => parcels.filter(p => !p.archived).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [parcels],
  );
  const archivedParcels = useMemo(
    () => parcels.filter(p => p.archived).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [parcels],
  );
  const summary = useMemo(() => {
    const pickup: PackageParcel[] = [];
    const delivered: PackageParcel[] = [];
    let moving = 0;
    for (const parcel of activeParcels) {
      const status = latestSnapshot(parcel)?.status;
      if (status === "pickup") pickup.push(parcel);
      if (status === "delivered") delivered.push(parcel);
      if (status === "in_transit" || status === "out_for_delivery") moving++;
    }
    return { pickup, delivered, moving };
  }, [activeParcels]);
  const visibleParcels = filter === "archived" ? archivedParcels : filter === "all" ? activeParcels : summary[filter];
  const filters = [
    ["all", "全部", activeParcels.length],
    ["pickup", "待取件", summary.pickup.length],
    ["delivered", "已完成", summary.delivered.length],
    ["archived", "已封存", archivedParcels.length],
  ] as const;
  const cared = useMemo(() => [...activeParcels].sort(byCare), [activeParcels]);
  const focus: PackageParcel | undefined = cared[0];
  const selected = parcels.find(p => p.id === selectedId) ?? null;
  const provider = defaultProvider(keys);
  /** 現在正在看哪一件：晚到的失敗說明要講清楚是哪一件的 */
  const viewingRef = useRef<string | null>(null);
  viewingRef.current = view === "detail" ? selectedId : null;

  // 首頁往上捲時，紙箱跟著內容一起走，字不會疊到箱子上
  useEffect(() => {
    const body = bodyRef.current;
    const scene = sceneRef.current;
    if (!body || !scene) return;
    // 從別頁退回清單要停在剛才那一件，其他頁都從最上面開始
    body.scrollTop = view === "all" ? listTopRef.current : 0;
    scene.style.transform = "";
    if (view !== "home") return;
    const follow = () => {
      const y = Math.max(0, body.scrollTop);
      scene.style.transform = y ? `translateY(${-y}px)` : "";
    };
    body.addEventListener("scroll", follow, { passive: true });
    return () => body.removeEventListener("scroll", follow);
  }, [view]);

  const origin: Origin = view === "detail" || view === "all" ? view : "home";

  /** 離開清單前記住捲到哪 */
  function keepListTop() {
    if (view === "all") listTopRef.current = bodyRef.current?.scrollTop ?? 0;
  }

  function openKeys(from: Origin) {
    keepListTop();
    const latest = loadPackageApiKeys();
    setKeys(latest);
    setKeyDraft(latest);
    setShowShip24Key(false);
    setShow17Key(false);
    setKeysFrom(from);
    setView("keys");
  }

  function openDetail(id: string, from: "home" | "all") {
    keepListTop();
    setSelectedId(id);
    setConfirmDeleteId(null);
    setDetailFrom(from);
    setView("detail");
  }

  function updateParcel(id: string, patch: Partial<PackageParcel>) {
    setParcels(patchParcel(id, p => ({ ...p, ...patch })));
  }

  /** 查一個單號。送出前照最新的存檔再看一次包裹、單號、金鑰都還在；結果寫給現在用這個單號的每一件 */
  async function queryNumber(parcelId: string, trackingNumber: string, useProvider: PackageProvider): Promise<NumberOutcome> {
    const parcel = loadParcels().find(p => p.id === parcelId);
    if (!parcel || !parcelNumbers(parcel).includes(trackingNumber)) return "gone";
    if (!keyFor(useProvider)) return "nokey";
    if (isGenerationRunning(numberRunKey(trackingNumber))) return "busy";
    const say = (text: string) => setNotice(viewingRef.current === parcelId ? text : `「${parcelName(parcel)}」${text}`);
    try {
      const result = await runGenerationOnce(numberRunKey(trackingNumber), () => trackParcel(useProvider, trackingNumber, keyFor(useProvider)));
      let used = false;
      setParcels(changeParcels(latest => latest.map(p => {
        // 查到一半單號被改掉：這次的結果（成功或失敗）都不屬於新的單號
        if (!parcelNumbers(p).includes(trackingNumber)) return p;
        if (p.id === parcelId) used = true;
        const { [trackingNumber]: _old, ...others } = p.numberErrors ?? {};
        const numberErrors = result.ok ? others : { ...others, [trackingNumber]: result.error };
        return {
          ...p,
          snapshots: result.ok ? { ...p.snapshots, [trackingNumber]: result.snapshot } : p.snapshots,
          numberErrors: Object.keys(numberErrors).length > 0 ? numberErrors : undefined,
          lastError: undefined,
        };
      })));
      if (!used) return "gone";
      if (!result.ok) say(result.error);
      return result.ok ? "ok" : "failed";
    } catch (error) {
      say(error instanceof Error ? error.message : "查詢失敗，請稍後再試。");
      return error instanceof GenerationBusyError ? "busy" : "failed";
    }
  }

  async function refreshNumber(parcel: PackageParcel, trackingNumber: string, useProvider: PackageProvider): Promise<void> {
    if (await queryNumber(parcel.id, trackingNumber, useProvider) === "nokey") {
      setNotice(
        useProvider === "ship24"
          ? "尚未設定 Ship24 金鑰，請先到「設定金鑰」填入免費金鑰。"
          : "尚未設定 17TRACK 金鑰，請先到「設定金鑰」填入免費金鑰。",
      );
      openKeys(origin);
    }
  }

  /** 「全部更新」裡的一件。done：這一輪已經查過的單號，兩件共用同一個單號時不再查一次 */
  async function refreshParcel(parcel: PackageParcel, use: PackageProvider, done: Map<string, NumberOutcome>): Promise<NumberOutcome> {
    const outcomes: NumberOutcome[] = [];
    for (const n of parcelNumbers(parcel)) {
      // 另一件查過同一個單號了：這件等的時候換了單號就不算更新到
      const known = done.get(n);
      const mine = known && loadParcels().some(p => p.id === parcel.id && parcelNumbers(p).includes(n));
      // eslint-disable-next-line no-await-in-loop
      const outcome: NumberOutcome = known ? (mine ? known : "gone") : await queryNumber(parcel.id, n, use);
      if (outcome === "ok" || outcome === "failed") done.set(n, outcome);
      outcomes.push(outcome);
      if (outcome === "nokey" || outcome === "gone") break;
    }
    const worst = (["nokey", "gone", "failed", "busy"] as const).find(kind => outcomes.includes(kind)) ?? "ok";
    // 有一個沒查到時，讓失敗原因留在畫面上
    if (worst === "ok") setNotice("已更新物流狀態。");
    return worst;
  }

  async function refreshAll() {
    if (refreshingAll) return;
    const use = defaultProvider(loadPackageApiKeys());
    if (!use) {
      setNotice("尚未設定任何金鑰，請先到「設定金鑰」填入免費的 Ship24 金鑰。");
      openKeys(origin);
      return;
    }
    // 已送達的不會再變，跳過省查詢額度；要重查可以點進去單獨更新
    const targets = activeParcels.filter((parcel) => !isFullyDelivered(parcel));
    if (targets.length === 0) {
      setNotice("包裹都已送達，不用再查。要重查可以點進去單獨更新。");
      return;
    }
    const skipped = activeParcels.length - targets.length;
    const count: Record<NumberOutcome, number> = { ok: 0, failed: 0, busy: 0, nokey: 0, gone: 0 };
    const done = new Map<string, NumberOutcome>();
    try {
      await runGenerationOnce(REFRESH_ALL_KEY, async () => {
        for (const [index, parcel] of targets.entries()) {
          // eslint-disable-next-line no-await-in-loop
          const outcome = await refreshParcel(parcel, use, done);
          count[outcome] += 1;
          if (outcome === "nokey") {
            // 等的時候把金鑰拿掉了：後面的都不查
            count.nokey = targets.length - index;
            break;
          }
        }
      });
      const rest = [
        count.failed > 0 ? `${count.failed} 個沒更新到，點進去看原因` : "",
        count.busy > 0 ? `${count.busy} 個正在查，等它查完就好` : "",
        count.gone > 0 ? `${count.gone} 個剛改過單號或刪掉了，沒有更新` : "",
        count.nokey > 0 ? `金鑰拿掉了，剩下 ${count.nokey} 個沒有查` : "",
      ].filter(Boolean);
      setNotice(
        (rest.length === 0 ? `${targets.length} 個包裹已更新。` : `${[...(count.ok > 0 || count.failed > 0 ? [`${count.ok} 個已更新`] : []), ...rest].join("，")}。`)
        + (skipped > 0 ? `已送達的 ${skipped} 個跳過。` : ""),
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "更新失敗，請稍後再試。");
    }
  }

  function openAddForm() {
    keepListTop();
    setEditingId(null);
    // 上次打到一半按了左上角返回：接著填；按「取消」或存好了才清空
    setDraft(addDraftRef.current);
    setFormError(null);
    setFormFrom(origin);
    setView("form");
  }

  function openEditForm(parcel: PackageParcel) {
    setEditingId(parcel.id);
    // 上次改到一半按了左上角返回：接著改；按「取消」或存好了才清空
    const kept = editDraftsRef.current[parcel.id];
    if (!kept) editBasesRef.current[parcel.id] = draftOf(parcel);
    setDraft(kept ?? draftOf(parcel));
    setFormFrom("detail");
    setFormError(null);
    setView("form");
  }

  function submitForm() {
    const target = editingId ? loadParcels().find(p => p.id === editingId) : undefined;
    // 別頁可能改過：這裡沒碰的欄位用最新的，不拿打開時的舊值蓋回去
    const base = editingId ? editBasesRef.current[editingId] : undefined;
    const form: FormDraft = target && base ? { ...draftOf(target), ...Object.fromEntries(Object.entries(draft).filter(([field, value]) => value !== base[field as keyof FormDraft])) } : draft;
    const trackingNumber = normalizeTrackingNumber(form.trackingNumber);
    if (!isPlausibleTrackingNumber(trackingNumber)) {
      setFormError("物流單號格式不正確。請貼上淘寶 / 蝦皮 App 裡的「物流單號」（不是訂單編號）。");
      return;
    }
    const lastMileNumber = normalizeTrackingNumber(form.lastMileNumber);
    if (lastMileNumber && !isPlausibleTrackingNumber(lastMileNumber)) {
      setFormError("第二組物流單號格式不正確，請檢查後再儲存。");
      return;
    }
    // 以前就存成一樣的，只改名稱時照樣存得了
    if (lastMileNumber && lastMileNumber === trackingNumber && !(target?.trackingNumber === trackingNumber && target.lastMileNumber === lastMileNumber)) {
      setFormError("兩組單號一樣。台灣段沒有另外的單號時，第二組留空就好。");
      return;
    }
    if (editingId) {
      if (!target) return;
      // 換掉的單號，舊快照不再適用；沒動到的那一段查過的留著
      const sameNumbers = trackingNumber === target.trackingNumber && lastMileNumber === (target.lastMileNumber ?? "");
      const reasons = Object.entries(target.numberErrors ?? {}).filter(([n]) => n === trackingNumber || n === lastMileNumber);
      const still = <T,>(rows: Record<string, T>) => Object.fromEntries(Object.entries(rows).filter(([n]) => n === trackingNumber || n === lastMileNumber));
      const snapshots = sameNumbers ? target.snapshots : still(target.snapshots);
      updateParcel(editingId, {
        nickname: form.nickname.trim(),
        platform: form.platform,
        trackingNumber,
        lastMileNumber: lastMileNumber || undefined,
        courierHint: form.courierHint.trim() || undefined,
        snapshots,
        // 只改名稱：沒查到的原因還是同一個，留著
        ...(sameNumbers ? {} : { lastError: undefined, numberErrors: reasons.length > 0 ? Object.fromEntries(reasons) : undefined }),
      });
      delete editDraftsRef.current[editingId];
      setNotice("已儲存修改。");
      setView("detail");
    } else {
      const parcel: PackageParcel = {
        id: createPackageId(),
        nickname: draft.nickname.trim(),
        platform: draft.platform,
        trackingNumber,
        lastMileNumber: lastMileNumber || undefined,
        courierHint: draft.courierHint.trim() || undefined,
        createdAt: new Date().toISOString(),
        archived: false,
        snapshots: {},
      };
      setParcels(changeParcels(latest => [parcel, ...latest]));
      addDraftRef.current = EMPTY_DRAFT;
      setFilter("all");
      setNotice("已新增包裹，按「更新」就會查詢。");
      openDetail(parcel.id, formFrom === "all" ? "all" : "home");
    }
  }

  function saveKeys() {
    const next = { ship24: keyDraft.ship24.trim(), track17: keyDraft.track17.trim() };
    const tooLong = next.ship24.length > PACKAGE_KEY_MAX ? "Ship24" : next.track17.length > PACKAGE_KEY_MAX ? "17TRACK" : "";
    if (tooLong) {
      setNotice(`${tooLong} 金鑰太長（最多 ${PACKAGE_KEY_MAX} 個字），還沒儲存，原本的還在。看看是不是多貼到別的字。`);
      return;
    }
    setKeys(next);
    savePackageApiKeys(next);
    setNotice("金鑰已儲存在本機。");
    setView(keysFrom === "detail" && !selected ? "home" : keysFrom);
  }

  /** 狀態圓點、狀態、上次查詢時間 */
  function renderStatusLine(parcel: PackageParcel) {
    const snap = latestSnapshot(parcel);
    const status = snap?.status ?? "unknown";
    const busy = [parcel.trackingNumber, parcel.lastMileNumber].some(n => n && isGenerationRunning(numberRunKey(n)));
    return (
      <p className="pkg-state" data-status={status}>
        <span className="pkg-dot" aria-hidden />
        <span>{PACKAGE_STATUS_LABELS[status]}</span>
        {busy || snap ? <span aria-hidden>·</span> : null}
        {busy ? <span>查詢中…</span> : snap ? <span>{formatWhen(snap.checkedAt) || "時間未知"} 查詢</span> : null}
      </p>
    );
  }

  /** 沒有進度可畫時，說明目前知道的事 */
  function stateNote(parcel: PackageParcel): string | null {
    const snap = latestSnapshot(parcel);
    if (!snap) return provider ? "還沒查詢過，按「更新」就能看到送到哪了。" : "填好查詢金鑰，就能看到送到哪了。";
    if (snap.status === "not_found") return "查無此單號，請確認貼的是物流單號。";
    if (["exception", "expired", "unknown"].includes(snap.status)) {
      return snap.latestEvent?.description || "官方尚未回傳物流事件。";
    }
    return null;
  }

  function renderNumberBlock(parcel: PackageParcel, trackingNumber: string, label: string) {
    const snap: PackageTrackingSnapshot | null = snapshotOf(parcel, trackingNumber);
    const busy = isGenerationRunning(numberRunKey(trackingNumber));
    const other: PackageProvider = provider === "ship24" ? "17track" : "ship24";
    return (
      <section className="pkg-section" key={trackingNumber}>
        <h3>{label}</h3>
        <p className="pkg-number-value">{trackingNumber}</p>
        <p className="pkg-small">
          {[
            parcel.lastMileNumber && snap ? PACKAGE_STATUS_LABELS[snap.status] : "",
            snap?.courierName ?? "",
            snap ? `上次查詢 ${formatWhen(snap.checkedAt) || "時間未知"}` : "尚未查詢過",
          ].filter(Boolean).join("・")}
        </p>
        <div className="pkg-actions">
          {provider ? (
            <button type="button" className="pkg-btn pkg-btn-primary" disabled={busy}
              onClick={() => void refreshNumber(parcel, trackingNumber, provider)}>
              <RotateCw size={16} className={busy ? "pkg-spin" : undefined} />
              {busy ? "查詢中…" : `更新（${PACKAGE_PROVIDER_LABELS[provider]}）`}
            </button>
          ) : (
            <button type="button" className="pkg-btn pkg-btn-primary" onClick={() => openKeys("detail")}>先設定查詢金鑰</button>
          )}
          {keys.ship24.trim() && keys.track17.trim() ? (
            <button type="button" className="pkg-btn" disabled={busy}
              onClick={() => void refreshNumber(parcel, trackingNumber, other)}>
              改用 {PACKAGE_PROVIDER_LABELS[other]} 查
            </button>
          ) : null}
        </div>
        {snap && snap.events.length > 0 ? (
          <ol className="pkg-timeline motion-stack" aria-label="物流紀錄">
            {snap.events.map((ev, i) => (
              <li key={`${ev.time ?? ""}-${i}`}>
                <p>{ev.description}</p>
                <p className="pkg-small">
                  {ev.location ? `${ev.location}・` : ""}
                  {formatWhen(ev.time) || "時間未提供"}
                </p>
              </li>
            ))}
          </ol>
        ) : snap ? (
          <p className="pkg-small pkg-no-events">官方尚未回傳物流事件，請稍後再查詢一次。</p>
        ) : null}
        <div className="pkg-links">
          <a className="pkg-link" href={providerTrackingUrl("ship24", trackingNumber)} target="_blank" rel="noreferrer">
            Ship24 官網 <ExternalLink size={13} />
          </a>
          <a className="pkg-link" href={providerTrackingUrl("17track", trackingNumber)} target="_blank" rel="noreferrer">
            17TRACK 官網 <ExternalLink size={13} />
          </a>
        </div>
      </section>
    );
  }

  const headerRight = view === "home" || view === "all" ? (
    <>
      <button type="button" className="pkg-icon-btn" aria-label="全部更新"
        disabled={refreshingAll || activeParcels.length === 0} onClick={() => void refreshAll()}>
        <RotateCw size={18.4} className={refreshingAll ? "pkg-spin" : undefined} />
      </button>
      <button type="button" className="pkg-icon-btn" aria-label="新增包裹" onClick={openAddForm}>
        <Plus size={23} />
      </button>
    </>
  ) : undefined;

  const back = {
    home: onClose,
    all: () => setView("home"),
    detail: () => setView(detailFrom),
    form: () => {
      if (editingId) editDraftsRef.current[editingId] = draft;
      else addDraftRef.current = draft;
      setView(formFrom);
    },
    keys: () => setView(keysFrom === "detail" && !selected ? "home" : keysFrom),
  }[view];

  const keysRow = (
    <button type="button" className="pkg-row" onClick={() => openKeys(origin)}>
      <span className="pkg-row-name">設定查詢金鑰</span>
      <span className="pkg-row-side">{provider ? PACKAGE_PROVIDER_LABELS[provider] : "還沒填"}<ChevronRight size={16} /></span>
    </button>
  );
  const allLink = (
    <button type="button" className="pkg-link" onClick={() => { setFilter(activeParcels.length ? "all" : "archived"); listTopRef.current = 0; setView("all"); }}>
      查看全部 <ChevronRight size={16} />
    </button>
  );
  const focusStatus = focus ? latestSnapshot(focus)?.status ?? "unknown" : "unknown";
  const focusNote = focus ? stateNote(focus) : null;
  const titles: Record<View, string> = {
    home: "包裹",
    all: "全部包裹",
    detail: "物流詳情",
    form: editingId ? "編輯包裹" : "新增包裹",
    keys: "查詢金鑰",
  };

  return (
    <div className="package-app-shell" data-view={view} data-arrive={arriving ? "" : undefined}>
      {/* 房間、地上的影子、紙箱分三層疊回設計圖那張；內頁的房間蓋在上面淡入 */}
      <div className="pkg-scene" aria-hidden="true">
        <ArtBackdrop src="/art/package/room.webp" darkSrc="/art/package/room-dark.webp" tone="#faf9f9" />
        <div className="pkg-move" ref={sceneRef}>
          <ArtBackdrop src="/art/package/room.webp" darkSrc="/art/package/room-dark.webp" tone="#faf9f9" />
          <div className="pkg-parcel">
            <div className="pkg-shadow" />
            <div className="pkg-box">{focus ? <ParcelLabel trackingNumber={focus.trackingNumber} /> : null}</div>
          </div>
        </div>
        <ArtBackdrop className="pkg-inner" src="/art/package/inner.webp" darkSrc="/art/package/inner-dark.webp" tone="#faf9f9" />
      </div>
      <PageShell title={titles[view]} onBack={back} rightAction={headerRight} bodyRef={bodyRef}>
        <div className="pkg-body" key={view}>
          {view === "home" && focus ? (
            <>
              <section className="pkg-focus" data-status={focusStatus}>
                <h2 className="pkg-name">{parcelName(focus)}</h2>
                {renderStatusLine(focus)}
                {focusNote ? <p className="pkg-note">{focusNote}</p> : <ParcelProgress status={focusStatus} still={!arriving} />}
                <button type="button" className="pkg-link pkg-more" onClick={() => openDetail(focus.id, "home")}>
                  物流詳情 <ChevronRight size={16} />
                </button>
              </section>
              <section className="pkg-others">
                <div className="pkg-others-head">
                  <h3>其他包裹</h3>
                  {allLink}
                </div>
                {cared.slice(1, provider ? 4 : 3).map(parcel => (
                  <button key={parcel.id} type="button" className="pkg-row" onClick={() => openDetail(parcel.id, "home")}>
                    <span className="pkg-row-name">{parcelName(parcel)}</span>
                    <span className="pkg-row-side">
                      {PACKAGE_STATUS_LABELS[latestSnapshot(parcel)?.status ?? "unknown"]}<ChevronRight size={16} />
                    </span>
                  </button>
                ))}
                {cared.length === 1 ? <p className="pkg-small">目前只有這一件</p> : null}
                {provider ? null : keysRow}
              </section>
            </>
          ) : null}

          {view === "home" && !focus ? (
            <section className="pkg-focus pkg-blank">
              <h2 className="pkg-name">還沒有包裹</h2>
              <p className="pkg-note">從淘寶或蝦皮複製物流單號貼進來，這裡會顯示送到哪了。訂單編號查不到物流。</p>
              <button type="button" className="pkg-btn pkg-btn-primary" onClick={openAddForm}>新增包裹</button>
              <div className="pkg-links">
                <button type="button" className="pkg-link" onClick={() => openKeys("home")}>
                  設定查詢金鑰 <ChevronRight size={16} />
                </button>
                {archivedParcels.length > 0 ? allLink : null}
              </div>
            </section>
          ) : null}

          {view === "all" ? (
            <>
              <div className="pkg-tabs" role="group" aria-label="篩選包裹">
                {filters.map(([key, label, count]) => (
                  <button key={key} type="button" className="pkg-tab" aria-pressed={filter === key} onClick={() => setFilter(key)}>
                    {label} <span>{count}</span>
                  </button>
                ))}
              </div>
              {filter === "all" && summary.moving + summary.pickup.length > 0 ? (
                <p className="pkg-small pkg-count">配送中 {summary.moving} 件・待取件 {summary.pickup.length} 件</p>
              ) : null}
              {visibleParcels.length === 0 ? (
                <div className="pkg-none" role="status">
                  <p>{{
                    all: "還沒有包裹",
                    pickup: "目前沒有待取件的包裹",
                    delivered: "目前沒有已完成的包裹",
                    archived: "沒有已封存的包裹",
                  }[filter]}</p>
                  {filter === "all"
                    ? <button type="button" className="pkg-btn" onClick={openAddForm}>新增包裹</button>
                    : <button type="button" className="pkg-btn" onClick={() => setFilter("all")}>查看全部</button>}
                </div>
              ) : (
                <ul className="pkg-list motion-stack" key={filter}>
                  {visibleParcels.map(parcel => {
                    const snap = latestSnapshot(parcel);
                    const status = snap?.status ?? "unknown";
                    const event = snap?.latestEvent;
                    return (
                      <li key={parcel.id}>
                        <button type="button" className="pkg-item" onClick={() => openDetail(parcel.id, "all")}>
                          <span className="pkg-item-top">
                            <span className="pkg-row-name">{parcelName(parcel)}</span>
                            <span className="pkg-row-side" data-status={status}>
                              <span className="pkg-dot" aria-hidden />{PACKAGE_STATUS_LABELS[status]}
                            </span>
                          </span>
                          <span className="pkg-item-event">
                            {event
                              ? [formatWhen(event.time), event.description].filter(Boolean).join("　")
                              : stateNote(parcel) ?? "官方尚未回傳物流事件。"}
                          </span>
                          <span className="pkg-small">
                            {[
                              PACKAGE_PLATFORM_LABELS[parcel.platform],
                              parcel.courierHint ?? "",
                              parcel.trackingNumber,
                              parcel.lastMileNumber ? "含最後一哩單號" : "",
                              snap ? `上次查詢 ${formatWhen(snap.checkedAt) || "時間未知"}` : "",
                            ].filter(Boolean).join("・")}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="pkg-list-foot">
                {keysRow}
                <p className="pkg-small">
                  畫面顯示上次向 Ship24 或 17TRACK 查詢的結果。跨境包裹抵台後若換了單號，可以在「編輯」加填第二組。
                </p>
              </div>
            </>
          ) : null}

          {view === "detail" && selected ? (
            <>
              <section className="pkg-focus">
                <h2 className="pkg-name">{parcelName(selected)}</h2>
                {renderStatusLine(selected)}
                {stateNote(selected)
                  ? <p className="pkg-note">{stateNote(selected)}</p>
                  : <ParcelProgress status={latestSnapshot(selected)?.status ?? "unknown"} />}
              </section>
              {selected.lastError ? <p className="pkg-error">{selected.lastError}</p> : null}
              {parcelNumbers(selected).map((n, i, all) => {
                const error = Object.entries(selected.numberErrors ?? {}).find(([key]) => key === n)?.[1];
                return error ? <p key={`error-${n}`} className="pkg-error">{all.length > 1 ? `${i === 0 ? "主要物流單號" : "最後一哩單號"}：${error}` : error}</p> : null;
              })}
              {renderNumberBlock(selected, selected.trackingNumber, selected.lastMileNumber ? "主要物流單號" : "物流單號")}
              {selected.lastMileNumber
                ? renderNumberBlock(selected, selected.lastMileNumber, "最後一哩單號（台灣段）")
                : null}
              <section className="pkg-section">
                <p className="pkg-small">
                  {[
                    PACKAGE_PLATFORM_LABELS[selected.platform],
                    selected.courierHint ?? "",
                    `加入於 ${formatWhen(selected.createdAt) || "時間未知"}`,
                  ].filter(Boolean).join("・")}
                </p>
                <div className="pkg-manage">
                  <button type="button" className="pkg-link" onClick={() => openEditForm(selected)}>編輯</button>
                  <button
                    type="button"
                    className="pkg-link"
                    onClick={() => {
                      updateParcel(selected.id, { archived: !selected.archived });
                      setNotice(selected.archived ? "已移回進行中。" : "已封存。");
                      setView(detailFrom);
                    }}
                  >
                    {selected.archived ? "移回進行中" : "封存"}
                  </button>
                  <button type="button" className="pkg-link pkg-link-danger" onClick={() => setConfirmDeleteId(selected.id)}>刪除</button>
                </div>
              </section>
            </>
          ) : null}

          {view === "form" ? (
            <form
              className="pkg-form"
              onSubmit={e => {
                e.preventDefault();
                submitForm();
              }}
            >
              <label className="pkg-field">
                <span>物流單號</span>
                <input
                  type="text"
                  value={draft.trackingNumber}
                  placeholder="貼上物流單號"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  onChange={e => setDraft({ ...draft, trackingNumber: e.target.value })}
                />
                <small>訂單編號無法查詢。請開啟訂單詳情，在淘寶的「查看物流」或蝦皮的「出貨資訊」複製單號。</small>
              </label>
              <label className="pkg-field">
                <span>名稱（選填）</span>
                <input
                  type="text"
                  value={draft.nickname}
                  maxLength={40}
                  placeholder="不填就顯示平台名稱"
                  onChange={e => setDraft({ ...draft, nickname: e.target.value })}
                />
              </label>
              <label className="pkg-field">
                <span>平台</span>
                <select
                  value={draft.platform}
                  onChange={e => setDraft({ ...draft, platform: e.target.value as PackagePlatform })}
                >
                  <option value="taobao">淘寶</option>
                  <option value="shopee">蝦皮</option>
                  <option value="other">其他</option>
                </select>
              </label>
              <label className="pkg-field">
                <span>台灣最後一哩單號（選填）</span>
                <input
                  type="text"
                  value={draft.lastMileNumber}
                  placeholder="跨境包裹到台灣後常換一組單號"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  onChange={e => setDraft({ ...draft, lastMileNumber: e.target.value })}
                />
              </label>
              <label className="pkg-field">
                <span>物流商提示（選填）</span>
                <input
                  type="text"
                  value={draft.courierHint}
                  maxLength={30}
                  placeholder="只供自己辨認，不影響查詢"
                  onChange={e => setDraft({ ...draft, courierHint: e.target.value })}
                />
              </label>
              {formError ? <p role="alert" className="pkg-error">{formError}</p> : null}
              <div className="pkg-actions">
                <button type="button" className="pkg-btn" onClick={() => {
                  if (editingId) delete editDraftsRef.current[editingId];
                  else addDraftRef.current = EMPTY_DRAFT;
                  setView(formFrom);
                }}>取消</button>
                <button type="submit" className="pkg-btn pkg-btn-primary">儲存</button>
              </div>
            </form>
          ) : null}

          {view === "keys" ? (
            <div className="pkg-form">
              <p className="pkg-small">
                自行申請一組金鑰即可開始查詢。金鑰只存在這支手機上，查詢時才會隨請求送往對應的物流服務。
              </p>
              <section className="pkg-key">
                <h3>Ship24（建議優先使用）</h3>
                <p className="pkg-small">{PACKAGE_PROVIDER_NOTES.ship24}</p>
                <p className="pkg-small">到 Ship24 官網註冊免費帳號，在 API Keys 頁複製金鑰。</p>
                <label className="pkg-field">
                  <span>Ship24 API 金鑰</span>
                  <span className="pkg-key-input">
                    <input
                      type={showShip24Key ? "text" : "password"}
                      value={keyDraft.ship24}
                      placeholder="貼上 Ship24 金鑰"
                      autoCapitalize="off"
                      autoCorrect="off"
                      onChange={e => setKeyDraft({ ...keyDraft, ship24: e.target.value })}
                    />
                    <button type="button" className="pkg-link" onClick={() => setShowShip24Key(v => !v)}>
                      {showShip24Key ? "隱藏" : "顯示"}
                    </button>
                  </span>
                </label>
                <a className="pkg-link" href="https://dashboard.ship24.com/integrations/api-keys" target="_blank" rel="noreferrer">
                  到 Ship24 申請免費金鑰 <ExternalLink size={13} />
                </a>
              </section>
              <section className="pkg-key">
                <h3>17TRACK（備用）</h3>
                <p className="pkg-small">{PACKAGE_PROVIDER_NOTES["17track"]}</p>
                <p className="pkg-small">
                  到 17TRACK API 官網註冊，在設定頁複製 Security Key（17token）。額度有限，請留給 Ship24 查不到的包裹。
                </p>
                <label className="pkg-field">
                  <span>17TRACK 金鑰（17token）</span>
                  <span className="pkg-key-input">
                    <input
                      type={show17Key ? "text" : "password"}
                      value={keyDraft.track17}
                      placeholder="貼上 17TRACK 金鑰"
                      autoCapitalize="off"
                      autoCorrect="off"
                      onChange={e => setKeyDraft({ ...keyDraft, track17: e.target.value })}
                    />
                    <button type="button" className="pkg-link" onClick={() => setShow17Key(v => !v)}>
                      {show17Key ? "隱藏" : "顯示"}
                    </button>
                  </span>
                </label>
                <a className="pkg-link" href="https://api.17track.net" target="_blank" rel="noreferrer">
                  到 17TRACK API 官網 <ExternalLink size={13} />
                </a>
              </section>
              <p className="pkg-small">
                台灣超商（7-ELEVEN、全家）、中華郵政、新竹物流等沒有免費公開查詢介面，
                且有驗證機制無法直接抓取，一律走上面兩個聚合商查詢，不做爬蟲。
              </p>
              <div className="pkg-actions">
                <button type="button" className="pkg-btn" onClick={back}>取消</button>
                <button type="button" className="pkg-btn pkg-btn-primary" onClick={saveKeys}>儲存金鑰</button>
              </div>
            </div>
          ) : null}
        </div>
      </PageShell>
      {view === "detail" && selected && confirmDeleteId === selected.id ? (
        <div className="pkg-scrim" onClick={() => setConfirmDeleteId(null)}>
          <div className="pkg-dialog" role="alertdialog" aria-modal="true" aria-labelledby="pkg-delete-title" aria-describedby="pkg-delete-note"
            tabIndex={-1} ref={focusDialog} onClick={e => e.stopPropagation()}
            onKeyDown={e => { if (e.key === "Escape") setConfirmDeleteId(null); }}>
            <h3 id="pkg-delete-title">確定要刪除此包裹？</h3>
            <p id="pkg-delete-note">「{parcelName(selected)}」刪除後無法復原。</p>
            <div className="pkg-actions">
              <button type="button" className="pkg-btn" onClick={() => setConfirmDeleteId(null)}>取消</button>
              <button
                type="button"
                className="pkg-btn pkg-btn-danger"
                onClick={() => {
                  setParcels(changeParcels(latest => latest.filter(p => p.id !== selected.id)));
                  delete editDraftsRef.current[selected.id];
                  setConfirmDeleteId(null);
                  setSelectedId(null);
                  setView(detailFrom);
                  setNotice("已刪除包裹。");
                }}
              >
                確定刪除
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {notice ? <div className="pkg-notice" role="status">{notice}</div> : null}
    </div>
  );
}
