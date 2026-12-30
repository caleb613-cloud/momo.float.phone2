"use client";

import { CHECKPHONE_EMPTY_HINT } from "@/lib/checkphone-config";
import { Clapperboard as EmptyMark } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type TouchEvent,
  type WheelEvent,
} from "react";
import { useScrollReturn } from "./use-scroll-return";
import { useCheckPhoneRefresh } from "@/lib/checkphone-refresh-tracker";
import {
  Bookmark,
  ChevronLeft,
  Clapperboard,
  Heart,
  MessageCircle,
  Music,
  Play,
  RefreshCw,
  Send,
  Trash2,
} from "lucide-react";
import { CheckPhoneBilingualText } from "@/components/checkphone/checkphone-bilingual-text";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import { InstagramCommentSheet, formatCount, getInstagramInitial } from "@/components/checkphone/checkphone-instagram-parts";
import { ConfirmDialog } from "@/components/ui";
import type { Character } from "@/lib/character-types";
import type {
  CheckPhoneDouyinPayload,
  CheckPhoneDouyinVideo,
  CheckPhoneSnapshot,
} from "@/lib/checkphone-config";
import { generateCheckPhoneDouyin } from "@/lib/checkphone-engine";
import {
  clearPhoneSnapshot,
  loadPhoneSnapshot,
  savePhoneSnapshot,
} from "@/lib/checkphone-storage";

type CheckPhoneDouyinPageProps = {
  character: Character;
  onBack: () => void;
};

type DouyinTabId = "works" | "saved" | "liked";
// 收藏、喜歡是他自己看得到的那兩格，用 IG 的書籤和愛心
const DOUYIN_TABS = [
  { id: "works", label: "Reels", icon: Clapperboard, empty: "還沒有發過 Reels" },
  { id: "saved", label: "收藏", icon: Bookmark, empty: "還沒有收藏" },
  { id: "liked", label: "喜歡", icon: Heart, empty: "還沒有喜歡的 Reels" },
] as const;

function hasCount(count: number | undefined): count is number {
  return Number.isFinite(count);
}

function formatProfileHandle(handle: string): string {
  // 以前存的可能自己帶著「抖音號：」
  return `@${handle.trim().replace(/^(?:抖音號|Reels ?帳號|帳號)[：:\s]*/, "").replace(/^@+/, "")}`;
}

function getTabVideos(
  payload: CheckPhoneDouyinPayload | null,
  tab: DouyinTabId,
): CheckPhoneDouyinVideo[] {
  if (!payload) return [];
  switch (tab) {
    case "saved":
      return payload.savedVideos;
    case "liked":
      return payload.likedVideos;
    case "works":
    default:
      return payload.works;
  }
}

function orderDouyinCommentsForThread(
  comments: CheckPhoneDouyinVideo["comments"],
): CheckPhoneDouyinVideo["comments"] {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const repliesByParent = new Map<string, CheckPhoneDouyinVideo["comments"]>();
  const roots: CheckPhoneDouyinVideo["comments"] = [];

  comments.forEach((comment) => {
    const parentId = comment.replyToCommentId;
    if (parentId && byId.has(parentId)) {
      const replies = repliesByParent.get(parentId) ?? [];
      replies.push(comment);
      repliesByParent.set(parentId, replies);
      return;
    }
    roots.push(comment);
  });

  const ordered: CheckPhoneDouyinVideo["comments"] = [];
  const visited = new Set<string>();
  const appendWithReplies = (comment: CheckPhoneDouyinVideo["comments"][number]) => {
    if (visited.has(comment.id)) return;
    visited.add(comment.id);
    ordered.push(comment);
    repliesByParent.get(comment.id)?.forEach(appendWithReplies);
  };

  roots.forEach(appendWithReplies);
  comments.forEach(appendWithReplies);
  return ordered;
}

export function CheckPhoneDouyinPage({
  character,
  onBack,
}: CheckPhoneDouyinPageProps) {
  const [snapshot, setSnapshot] =
    useState<CheckPhoneSnapshot<CheckPhoneDouyinPayload> | null>(null);
  const [selectedTab, setSelectedTab] = useState<DouyinTabId>("works");
  const listRef = useScrollReturn("list");
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useCheckPhoneRefresh(character.id, "douyin", setSnapshot, (message) => setError(message));
  const [error, setError] = useState<string | null>(null);
  const [debugRawOutput, setDebugRawOutput] = useState<string | null>(null);
  const [debugSanitizedOutput, setDebugSanitizedOutput] = useState<string | null>(null);
  const [debugParseError, setDebugParseError] = useState<string | null>(null);
  const [debugNormalizeError, setDebugNormalizeError] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [captionCanExpand, setCaptionCanExpand] = useState(false);
  const [collapsedCaption, setCollapsedCaption] = useState("");
  const [detailDragOffset, setDetailDragOffset] = useState(0);
  const [detailDragSettling, setDetailDragSettling] = useState(false);
  const [detailDragDirection, setDetailDragDirection] =
    useState<"previous" | "next" | null>(null);
  const captionMeasureRef = useRef<HTMLDivElement | null>(null);
  const snapshotRef = useRef<CheckPhoneSnapshot<CheckPhoneDouyinPayload> | null>(null);
  const detailTouchStartYRef = useRef<number | null>(null);
  const detailLastWheelAtRef = useRef(0);
  const detailSettleTimerRef = useRef<number | null>(null);

  // 重新整理拿到新內容後，進頁時讀到的舊資料晚到就不套用
  const freshRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setError(null);
    setDebugRawOutput(null);
    setDebugSanitizedOutput(null);
    setDebugParseError(null);
    setDebugNormalizeError(null);
    snapshotRef.current = null;
    setSnapshot(null);
    setSelectedTab("works");
    setSelectedVideoId(null);
    setCommentsOpen(false);
    setCaptionExpanded(false);
    setCaptionCanExpand(false);
    setCollapsedCaption("");
    setDetailDragOffset(0);
    setDetailDragSettling(false);
    setDetailDragDirection(null);
    const seq = freshRef.current;
    (async () => {
      const cached = await loadPhoneSnapshot<CheckPhoneDouyinPayload>(
        character.id,
        "douyin",
      );
      if (cancelled || seq !== freshRef.current) return;
      snapshotRef.current = cached;
      setSnapshot(cached);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [character.id]);

  useEffect(() => {
    setCaptionExpanded(false);
    setCaptionCanExpand(false);
    setCollapsedCaption("");
    setDetailDragOffset(0);
    setDetailDragSettling(false);
    setDetailDragDirection(null);
  }, [selectedVideoId]);

  async function handleRefresh() {
    if (loading) return;
    setLoading(true);
    setError(null);
    setDebugRawOutput(null);
    setDebugSanitizedOutput(null);
    setDebugParseError(null);
    setDebugNormalizeError(null);
    const previousSnapshot = snapshotRef.current;
    const {
      payload,
      summary,
      error: nextError,
      debugRawOutput: nextDebugRawOutput,
      debugSanitizedOutput: nextDebugSanitizedOutput,
      debugParseError: nextDebugParseError,
      debugNormalizeError: nextDebugNormalizeError,
    } = await generateCheckPhoneDouyin(
      character.id,
      previousSnapshot?.payload ?? null,
      previousSnapshot?.updatedAt,
    );
    if (payload) {
      const now = new Date().toISOString();
      const nextSnapshot: CheckPhoneSnapshot<CheckPhoneDouyinPayload> = {
        id: `${character.id}:douyin`,
        characterId: character.id,
        appId: "douyin",
        generatedAt: previousSnapshot?.generatedAt ?? now,
        updatedAt: now,
        summary,
        payload,
      };
      await savePhoneSnapshot(nextSnapshot);
      snapshotRef.current = nextSnapshot;
      freshRef.current += 1;
      setSnapshot(nextSnapshot);
      setSelectedVideoId(null);
      setCommentsOpen(false);
      setCaptionExpanded(false);
      setCaptionCanExpand(false);
      setCollapsedCaption("");
      setDetailDragOffset(0);
      setDetailDragSettling(false);
      setDetailDragDirection(null);
    }
    setError(nextError ?? null);
    setDebugRawOutput(nextDebugRawOutput ?? null);
    setDebugSanitizedOutput(nextDebugSanitizedOutput ?? null);
    setDebugParseError(nextDebugParseError ?? null);
    setDebugNormalizeError(nextDebugNormalizeError ?? null);
    setLoading(false, nextError);
    setLoaded(true);
  }

  async function handleClear() {
    if (loading) return;
    snapshotRef.current = null;
    await clearPhoneSnapshot(character.id, "douyin");
    setSnapshot(null);
    setSelectedVideoId(null);
    setCommentsOpen(false);
    setCaptionExpanded(false);
    setCaptionCanExpand(false);
    setCollapsedCaption("");
    setDetailDragOffset(0);
    setDetailDragSettling(false);
    setDetailDragDirection(null);
    setSelectedTab("works");
    setError(null);
    setDebugRawOutput(null);
    setDebugSanitizedOutput(null);
    setDebugParseError(null);
    setDebugNormalizeError(null);
    setLoaded(true);
    setConfirmClearOpen(false);
  }

  const payload = snapshot?.payload ?? null;
  const douyinNickname = payload?.profile.name.trim() ?? "";
  const characterName = character.name.trim();
  const resolveDouyinDisplayName = (name: string | undefined) => {
    const trimmed = name?.trim() ?? "";
    if (!trimmed) return "";
    const unprefixedName = trimmed.replace(/^@+/, "");
    return douyinNickname && characterName && unprefixedName === characterName
      ? douyinNickname
      : trimmed;
  };
  const currentVideos = useMemo(
    () => getTabVideos(payload, selectedTab),
    [payload, selectedTab],
  );
  const activeTab = DOUYIN_TABS.find((tab) => tab.id === selectedTab) ?? DOUYIN_TABS[0];
  const allVideos = useMemo(
    () =>
      payload
        ? [...payload.works, ...payload.savedVideos, ...payload.likedVideos]
        : [],
    [payload],
  );
  const activeVideo = useMemo(
    () => allVideos.find((video) => video.id === selectedVideoId) ?? null,
    [allVideos, selectedVideoId],
  );
  const activeVideoIndex = useMemo(
    () => currentVideos.findIndex((video) => video.id === selectedVideoId),
    [currentVideos, selectedVideoId],
  );
  const activeVideoId = activeVideo?.id ?? null;
  const activeVideoCaption = activeVideo?.caption ?? "";
  const activeVideoComments = useMemo(
    () => (activeVideo ? orderDouyinCommentsForThread(activeVideo.comments) : []),
    [activeVideo],
  );
  const detailMovableStyle: CSSProperties = {
    transform: `translate3d(0, ${detailDragOffset}px, 0)`,
    transition: detailDragSettling
      ? "transform 170ms cubic-bezier(0.2, 0.82, 0.2, 1)"
      : "none",
    willChange: "transform",
  };
  const detailPreviewVideo = detailDragDirection
    ? getDetailVideoByDirection(detailDragDirection)
    : undefined;
  const detailPreviewStyle: CSSProperties | null = detailDragDirection
    ? {
        transform:
          detailDragDirection === "next"
            ? `translate3d(0, calc(${detailDragOffset}px + 100vh), 0)`
            : `translate3d(0, calc(${detailDragOffset}px - 100vh), 0)`,
        transition: detailDragSettling
          ? "transform 170ms cubic-bezier(0.2, 0.82, 0.2, 1)"
          : "none",
        willChange: "transform",
        pointerEvents: "none",
      }
    : null;

  useEffect(() => {
    return () => {
      if (detailSettleTimerRef.current !== null) {
        window.clearTimeout(detailSettleTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!activeVideoCaption || captionExpanded) return;
    const frame = window.requestAnimationFrame(() => {
      const measureNode = captionMeasureRef.current;
      if (!measureNode) return;

      const caption = activeVideoCaption;
      const computedStyle = window.getComputedStyle(measureNode);
      const lineHeight = Number.parseFloat(computedStyle.lineHeight) || 19.6;
      const maxHeight = lineHeight * 3 + 1;

      measureNode.textContent = caption;
      if (measureNode.scrollHeight <= maxHeight) {
        setCaptionCanExpand(false);
        setCollapsedCaption(caption);
        return;
      }

      let left = 0;
      let right = caption.length;
      let best = "";
      while (left <= right) {
        const middle = Math.floor((left + right) / 2);
        const candidate = caption.slice(0, middle).trimEnd();
        measureNode.textContent = `${candidate}…  更多`;
        if (measureNode.scrollHeight <= maxHeight) {
          best = candidate;
          left = middle + 1;
        } else {
          right = middle - 1;
        }
      }

      setCaptionCanExpand(true);
      setCollapsedCaption(best.slice(0, Math.max(0, best.length - 1)).trimEnd());
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeVideoId, activeVideoCaption, captionExpanded]);

  function getDetailVideoByDirection(direction: "previous" | "next") {
    if (activeVideoIndex < 0) return;
    const nextIndex =
      direction === "previous" ? activeVideoIndex - 1 : activeVideoIndex + 1;
    return currentVideos[nextIndex];
  }

  function switchDetailVideo(direction: "previous" | "next") {
    const nextVideo = getDetailVideoByDirection(direction);
    if (!nextVideo) return;
    setSelectedVideoId(nextVideo.id);
  }

  /** 停掉還沒完成的換片，畫面回到目前這支 */
  function cancelDetailSettle() {
    if (detailSettleTimerRef.current !== null) {
      window.clearTimeout(detailSettleTimerRef.current);
      detailSettleTimerRef.current = null;
    }
    detailTouchStartYRef.current = null;
    setDetailDragSettling(false);
    setDetailDragOffset(0);
    setDetailDragDirection(null);
  }

  function handleDetailTouchStart(event: TouchEvent<HTMLDivElement>) {
    if (commentsOpen) return;
    if (detailSettleTimerRef.current !== null) {
      window.clearTimeout(detailSettleTimerRef.current);
      detailSettleTimerRef.current = null;
    }
    setDetailDragSettling(false);
    setDetailDragOffset(0);
    setDetailDragDirection(null);
    detailTouchStartYRef.current = event.touches[0]?.clientY ?? null;
  }

  function handleDetailTouchMove(event: TouchEvent<HTMLDivElement>) {
    if (commentsOpen) return;
    const startY = detailTouchStartYRef.current;
    const currentY = event.touches[0]?.clientY;
    if (startY === null || currentY === undefined) return;
    const deltaY = currentY - startY;
    if (Math.abs(deltaY) < 2) return;
    const direction = deltaY < 0 ? "next" : "previous";
    const nextVideo = getDetailVideoByDirection(direction);
    if (!nextVideo) {
      setDetailDragOffset(0);
      setDetailDragDirection(null);
      return;
    }
    event.preventDefault();
    setDetailDragSettling(false);
    setDetailDragDirection(direction);
    setDetailDragOffset(deltaY);
  }

  function handleDetailTouchEnd(event: TouchEvent<HTMLDivElement>) {
    if (commentsOpen) return;
    const startY = detailTouchStartYRef.current;
    detailTouchStartYRef.current = null;
    const endY = event.changedTouches[0]?.clientY;
    if (startY === null || endY === undefined) return;
    const deltaY = endY - startY;
    if (Math.abs(deltaY) < 54) {
      setDetailDragSettling(true);
      setDetailDragOffset(0);
      detailSettleTimerRef.current = window.setTimeout(() => {
        setDetailDragSettling(false);
        setDetailDragDirection(null);
        detailSettleTimerRef.current = null;
      }, 170);
      return;
    }
    const direction = deltaY < 0 ? "next" : "previous";
    const nextVideo = getDetailVideoByDirection(direction);
    if (!nextVideo) {
      setDetailDragSettling(true);
      setDetailDragOffset(0);
      detailSettleTimerRef.current = window.setTimeout(() => {
        setDetailDragSettling(false);
        setDetailDragDirection(null);
        detailSettleTimerRef.current = null;
      }, 170);
      return;
    }
    const exitOffset =
      direction === "next" ? -window.innerHeight : window.innerHeight;
    setDetailDragSettling(true);
    setDetailDragDirection(direction);
    setDetailDragOffset(exitOffset);
    detailSettleTimerRef.current = window.setTimeout(() => {
      setSelectedVideoId(nextVideo.id);
      setDetailDragSettling(false);
      setDetailDragOffset(0);
      setDetailDragDirection(null);
      detailSettleTimerRef.current = null;
    }, 170);
  }

  function handleDetailWheel(event: WheelEvent<HTMLDivElement>) {
    if (commentsOpen || Math.abs(event.deltaY) < 26) return;
    const now = Date.now();
    if (now - detailLastWheelAtRef.current < 420) return;
    const direction = event.deltaY > 0 ? "next" : "previous";
    // 到頭沒換片就不算一次，反向立刻有效
    if (!getDetailVideoByDirection(direction)) return;
    detailLastWheelAtRef.current = now;
    switchDetailVideo(direction);
  }

  /** 展開的文案太長時在裡面捲，不當成換片 */
  const keepInCaption = captionExpanded
    ? {
        onTouchStart: (event: TouchEvent<HTMLDivElement>) => event.stopPropagation(),
        onTouchMove: (event: TouchEvent<HTMLDivElement>) => event.stopPropagation(),
        onWheel: (event: WheelEvent<HTMLDivElement>) => event.stopPropagation(),
      }
    : {};

  function renderDetailMovingLayer(
    video: CheckPhoneDouyinVideo,
    layerStyle: CSSProperties,
    isPreview = false,
  ) {
    const videoAuthor =
      resolveDouyinDisplayName(video.authorName) || payload?.profile.name || "";
    const expanded = captionExpanded && !isPreview;
    const canExpand = captionCanExpand && !isPreview;
    const description = video.videoDescription?.trim() || "";
    return (
      <div className="cp-douyin-detail-layer" style={layerStyle}>
        <div className="cp-douyin-visual">
          {video.coverIcon ? <span className="cp-douyin-visual-icon">{video.coverIcon}</span> : null}
          {description ? (
            <div className="cp-douyin-visual-text">
              <CheckPhoneBilingualText text={description} tone="light" />
            </div>
          ) : null}
        </div>
        <div className="cp-douyin-shade" aria-hidden="true" />

        <div className="cp-douyin-rail">
          <div className="cp-douyin-rail-item" {...(selectedTab === "liked" ? { "data-liked": "" } : {})}>
            <Heart size={27} strokeWidth={1.9} />
            {hasCount(video.likeCount) ? <span>{formatCount(video.likeCount)}</span> : null}
          </div>
          <button type="button" className="cp-douyin-rail-item" aria-label="留言" onClick={isPreview ? undefined : () => setCommentsOpen(true)}>
            <MessageCircle size={27} strokeWidth={1.9} />
            <span>{formatCount(video.commentCount ?? video.comments.length)}</span>
          </button>
          <button aria-hidden="true" tabIndex={-1} data-cp-deco="" type="button" className="cp-douyin-rail-item">
            <Send size={25} strokeWidth={1.9} />
          </button>
          <div className="cp-douyin-rail-item" {...(selectedTab === "saved" ? { "data-saved": "" } : {})}>
            <Bookmark size={26} strokeWidth={1.9} />
            {hasCount(video.saveCount) ? <span>{formatCount(video.saveCount)}</span> : null}
          </div>
        </div>

        <div className="cp-douyin-copy">
          <div className="cp-douyin-author">
            <span className="cp-douyin-author-avatar">{getInstagramInitial(videoAuthor)}</span>
            <span className="cp-douyin-author-name">{videoAuthor}</span>
          </div>
          {video.title.trim() ? (
            <div className="cp-douyin-title">
              <CheckPhoneBilingualText text={video.title} tone="light" />
            </div>
          ) : null}
          <div className="cp-douyin-caption" {...(expanded ? { "data-expanded": "" } : {})} {...(isPreview ? {} : keepInCaption)}>
            {isPreview ? null : (
              <div ref={captionMeasureRef} aria-hidden="true" className="cp-douyin-caption-measure" />
            )}
            <CheckPhoneBilingualText
              text={canExpand && !expanded ? `${collapsedCaption}…` : video.caption}
              tone="light"
            />
            {canExpand ? (
              <>
                {"  "}
                <button type="button" className="cp-douyin-more" onClick={() => setCaptionExpanded((current) => !current)}>
                  {expanded ? "收起" : "更多"}
                </button>
              </>
            ) : null}
          </div>
          <div className="cp-douyin-meta">
            <span className="cp-douyin-audio"><Music size={12} strokeWidth={2} /><span>{videoAuthor} · 原創音訊</span></span>
            {hasCount(video.playCount) ? <span className="cp-douyin-plays">{`${formatCount(video.playCount)} 次播放`}</span> : null}
          </div>
        </div>
      </div>
    );
  }

  const shownComments = activeVideo?.comments.length ?? 0;
  const totalComments = Math.max(shownComments, activeVideo?.commentCount ?? 0);

  return (
    <div className="cp-douyin-module">
      {!activeVideo && (
        <>
          <header className="cp-instagram-appbar">
            <button type="button" className="cp-instagram-nav-btn" onClick={onBack} aria-label="返回">
              <ChevronLeft size={23} strokeWidth={2.4} />
            </button>
            <div className="cp-instagram-header-stack">
              <div className="cp-instagram-header-title">Reels</div>
              <div className="cp-instagram-header-subtitle">{payload?.profile.handle ? formatProfileHandle(payload.profile.handle) : "個人檔案"}</div>
            </div>
            <div className="cp-appbar-actions">
              <button type="button" className="cp-instagram-nav-btn" onClick={handleRefresh} disabled={loading} aria-label="重新整理">
                <RefreshCw size={16} strokeWidth={2.25} className={loading ? "cp-spin" : ""} />
              </button>
              <button type="button" className="cp-instagram-nav-btn" onClick={() => setConfirmClearOpen(true)} disabled={loading || !snapshot} aria-label="清除這頁內容">
                <Trash2 size={16} strokeWidth={2.15} />
              </button>
            </div>
          </header>

          {loading && (
            <div className="cp-refresh-indicator cp-refresh-indicator--floating" aria-live="polite">
              <span className="cp-refresh-indicator-text">正在重新整理 Reels</span>
              <span className="cp-refresh-indicator-dots" aria-hidden="true">
                <i></i><i></i><i></i>
              </span>
            </div>
          )}

          <div ref={listRef} className="cp-instagram-body">
            {!loaded && <div className="cp-instagram-status">正在同步主頁...</div>}

            {loaded && !payload && !loading && (
              <div className="cp-instagram-status cp-empty-copy">
                <EmptyMark aria-hidden="true" className="cp-empty-mark" size={39} strokeWidth={1.15} />
                <p>還沒有 Reels 內容</p>
                <span className="cp-instagram-hint">{CHECKPHONE_EMPTY_HINT}</span>
              </div>
            )}

            {error ? (
              <CheckPhoneDebugErrorCard
                onRetry={handleRefresh}
                error={error}
                debugRawOutput={debugRawOutput}
                debugSanitizedOutput={debugSanitizedOutput}
                debugParseError={debugParseError}
                debugNormalizeError={debugNormalizeError}
              />
            ) : null}

            {payload && (
              <>
                <section className="cp-instagram-profile-card">
                  <div className="cp-instagram-profile-top">
                    <div className="cp-instagram-profile-avatar">{getInstagramInitial(payload.profile.name)}</div>
                    <div className="cp-instagram-profile-stats">
                      <div><strong>{payload.works.length}</strong><span>貼文</span></div>
                      {hasCount(payload.profile.followerCount) ? <div><strong>{formatCount(payload.profile.followerCount)}</strong><span>粉絲</span></div> : null}
                      {hasCount(payload.profile.followingCount) ? <div><strong>{formatCount(payload.profile.followingCount)}</strong><span>追蹤中</span></div> : null}
                    </div>
                  </div>
                  <div className="cp-instagram-profile-main">
                    <h3>{payload.profile.name}</h3>
                    {payload.profile.handle ? <span>{formatProfileHandle(payload.profile.handle)}</span> : null}
                    <p><CheckPhoneBilingualText text={payload.profile.bio} tone="instagram" /></p>
                  </div>
                  <div className="cp-instagram-profile-actions">
                    <button aria-hidden="true" tabIndex={-1} data-cp-deco="" type="button">編輯個人檔案</button>
                    <button aria-hidden="true" tabIndex={-1} data-cp-deco="" type="button">分享個人檔案</button>
                  </div>
                </section>

                <div className="cp-douyin-tabs cp-pinned-tabs" role="tablist">
                  {DOUYIN_TABS.map(({ id, label, icon: Icon }) => (
                    <button key={id} type="button" role="tab" aria-label={label} aria-selected={id === selectedTab} onClick={() => setSelectedTab(id)}>
                      <Icon size={19} strokeWidth={1.9} />
                    </button>
                  ))}
                </div>

                {currentVideos.length > 0 ? (
                  <div className="cp-instagram-grid">
                    {currentVideos.map((video) => (
                      <button
                        key={video.id}
                        type="button"
                        className="cp-instagram-tile cp-douyin-tile"
                        aria-label={video.title || "Reels"}
                        onClick={() => {
                          setSelectedVideoId(video.id);
                          setCommentsOpen(false);
                        }}
                      >
                        <div className="cp-instagram-tile-cover">{video.coverIcon || <span className="cp-douyin-tile-title">{video.title}</span>}</div>
                        {hasCount(video.playCount) ? (
                          <span className="cp-instagram-tile-caption cp-douyin-tile-plays"><Play size={11} strokeWidth={2} />{formatCount(video.playCount)}</span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="cp-instagram-status">{activeTab.empty}</div>
                )}
              </>
            )}
          </div>
        </>
      )}

      {payload && activeVideo && (
        <div
          key={activeVideo.id}
          className="cp-douyin-detail"
          onTouchStart={handleDetailTouchStart}
          onTouchMove={handleDetailTouchMove}
          onTouchEnd={handleDetailTouchEnd}
          onTouchCancel={cancelDetailSettle}
          onWheel={handleDetailWheel}
        >
          <header className="cp-douyin-detail-topbar">
            <button
              type="button"
              aria-label="返回"
              onClick={() => {
                cancelDetailSettle();
                setSelectedVideoId(null);
              }}
            >
              <ChevronLeft size={26} strokeWidth={2} />
            </button>
            <span>Reels</span>
          </header>

          {detailPreviewVideo && detailPreviewStyle
            ? renderDetailMovingLayer(detailPreviewVideo, detailPreviewStyle, true)
            : null}
          {renderDetailMovingLayer(activeVideo, detailMovableStyle)}

          <button type="button" className="cp-douyin-video-commentbar" onClick={() => setCommentsOpen(true)}>
            <span>新增留言…</span>
          </button>

          {commentsOpen && (
            <InstagramCommentSheet
              topic={activeVideo.title || "留言"}
              ownerName={resolveDouyinDisplayName(activeVideo.authorName) || payload.profile.name}
              comments={activeVideoComments.map((comment) => ({
                id: comment.id,
                authorName: resolveDouyinDisplayName(comment.authorName),
                text: comment.text,
                createdAt: comment.createdAt,
                replyName: resolveDouyinDisplayName(comment.replyTo) || undefined,
              }))}
              note={totalComments > shownComments
                ? <p className="cp-douyin-sheet-note">{shownComments ? `共 ${formatCount(totalComments)} 則，這裡看得到 ${shownComments} 則` : "這次沒有附上留言內容"}</p>
                : shownComments ? null : <p className="cp-douyin-sheet-note">還沒有留言</p>}
              onClose={() => setCommentsOpen(false)}
            />
          )}
        </div>
      )}

      {confirmClearOpen && (
        <ConfirmDialog
          title="清空 Reels 內容？"
          message="確認後會清空目前 Reels 快取。之後重新整理時，不會再帶入舊 Reels 內容。"
          variant="danger"
          confirmLabel="確認清空"
          cancelLabel="取消"
          onConfirm={handleClear}
          onCancel={() => setConfirmClearOpen(false)}
        />
      )}
    </div>
  );
}
