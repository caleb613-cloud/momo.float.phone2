"use client";

import { CHECKPHONE_EMPTY_HINT } from "@/lib/checkphone-config";
import { Camera as EmptyMark } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useScrollReturn } from "./use-scroll-return";
import { useCheckPhoneRefresh } from "@/lib/checkphone-refresh-tracker";
import {
  Bookmark,
  ChevronLeft,
  Clapperboard,
  Grid3X3,
  Heart,
  MessageCircle,
  MoreHorizontal,
  RefreshCw,
  Send,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { CheckPhoneBilingualText } from "@/components/checkphone/checkphone-bilingual-text";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import { InstagramCommentSheet, formatCount, formatInstagramRelativeTime, getInstagramInitial } from "@/components/checkphone/checkphone-instagram-parts";
import { ConfirmDialog } from "@/components/ui";
import type { Character } from "@/lib/character-types";
import type {
  CheckPhoneInstagramPayload,
  CheckPhoneSnapshot,
} from "@/lib/checkphone-config";
import { generateCheckPhoneInstagram } from "@/lib/checkphone-engine";
import { clearPhoneSnapshot, loadPhoneSnapshot, savePhoneSnapshot } from "@/lib/checkphone-storage";

type CheckPhoneInstagramPageProps = {
  character: Character;
  onBack: () => void;
};

function normalizeInstagramHandle(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "@instagram";
  return trimmed.startsWith("@") ? trimmed : `@${trimmed}`;
}

export function CheckPhoneInstagramPage({ character, onBack }: CheckPhoneInstagramPageProps) {
  const [snapshot, setSnapshot] = useState<CheckPhoneSnapshot<CheckPhoneInstagramPayload> | null>(null);
  const [selectedPostId, setSelectedPostId] = useState<string | null>(null);
  const listRef = useScrollReturn(selectedPostId ? null : "list");
  const [commentSheetPostId, setCommentSheetPostId] = useState<string | null>(null);
  const [selectedHighlightId, setSelectedHighlightId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useCheckPhoneRefresh(character.id, "instagram", setSnapshot, (message) => setError(message));
  const [error, setError] = useState<string | null>(null);
  const [debugRawOutput, setDebugRawOutput] = useState<string | null>(null);
  const [debugSanitizedOutput, setDebugSanitizedOutput] = useState<string | null>(null);
  const [debugParseMode, setDebugParseMode] = useState<"raw" | "sanitized" | "failed" | null>(null);
  const [debugParseError, setDebugParseError] = useState<string | null>(null);
  const [debugNormalizeError, setDebugNormalizeError] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  // 重新整理拿到新內容後，進頁時讀到的舊資料晚到就不套用
  const freshRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setError(null);
    setSnapshot(null);
    setSelectedPostId(null);
    setCommentSheetPostId(null);
    setSelectedHighlightId(null);
    setDebugRawOutput(null);
    setDebugSanitizedOutput(null);
    setDebugParseMode(null);
    setDebugParseError(null);
    setDebugNormalizeError(null);
    const seq = freshRef.current;
    (async () => {
      const cached = await loadPhoneSnapshot<CheckPhoneInstagramPayload>(character.id, "instagram");
      if (cancelled || seq !== freshRef.current) return;
      setSnapshot(cached);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [character.id]);

  async function handleRefresh() {
    if (loading) return;
    setLoading(true);
    setError(null);
    setDebugRawOutput(null);
    setDebugSanitizedOutput(null);
    setDebugParseMode(null);
    setDebugParseError(null);
    setDebugNormalizeError(null);
    const {
      payload,
      summary,
      error: nextError,
      debugRawOutput: nextDebugRawOutput,
      debugSanitizedOutput: nextDebugSanitizedOutput,
      debugParseMode: nextDebugParseMode,
      debugParseError: nextDebugParseError,
      debugNormalizeError: nextDebugNormalizeError,
    } = await generateCheckPhoneInstagram(character.id, snapshot?.payload ?? null, snapshot?.updatedAt);
    if (payload) {
      const now = new Date().toISOString();
      const nextSnapshot: CheckPhoneSnapshot<CheckPhoneInstagramPayload> = {
        id: `${character.id}:instagram`,
        characterId: character.id,
        appId: "instagram",
        generatedAt: snapshot?.generatedAt ?? now,
        updatedAt: now,
        summary,
        payload,
      };
      await savePhoneSnapshot(nextSnapshot);
      freshRef.current += 1;
      setSnapshot(nextSnapshot);
      setSelectedPostId(null);
      setCommentSheetPostId(null);
      setSelectedHighlightId(null);
    }
    setError(nextError ?? null);
    setDebugRawOutput(nextDebugRawOutput ?? null);
    setDebugSanitizedOutput(nextDebugSanitizedOutput ?? null);
    setDebugParseMode(nextDebugParseMode ?? null);
    setDebugParseError(nextDebugParseError ?? null);
    setDebugNormalizeError(nextDebugNormalizeError ?? null);
    setLoading(false, nextError);
    setLoaded(true);
  }

  async function handleClear() {
    if (loading) return;
    await clearPhoneSnapshot(character.id, "instagram");
    setSnapshot(null);
    setSelectedPostId(null);
    setCommentSheetPostId(null);
    setSelectedHighlightId(null);
    setError(null);
    setDebugRawOutput(null);
    setDebugSanitizedOutput(null);
    setDebugParseMode(null);
    setDebugParseError(null);
    setDebugNormalizeError(null);
    setLoaded(true);
    setConfirmClearOpen(false);
  }

  const payload = snapshot?.payload ?? null;
  const posts = payload?.posts ?? [];
  const highlights = payload?.highlights?.length
    ? payload.highlights
    : posts.slice(0, 5).map((post, index) => ({
      id: `ig_highlight_fallback_${index + 1}`,
      title: post.imageDescription?.split(/\s+/)[0] || post.location || "post",
      coverIcon: post.coverIcon,
      description: post.imageDescription || post.caption,
    }));
  const activePost = useMemo(
    () => posts.find((post) => post.id === selectedPostId) ?? null,
    [posts, selectedPostId],
  );
  const commentSheetPost = useMemo(
    () => posts.find((post) => post.id === commentSheetPostId) ?? null,
    [posts, commentSheetPostId],
  );
  const selectedHighlight = useMemo(
    () => highlights.find((highlight) => highlight.id === selectedHighlightId) ?? null,
    [highlights, selectedHighlightId],
  );
  const feedPosts = useMemo(() => {
    if (!activePost) return [];
    return [activePost, ...posts.filter((post) => post.id !== activePost.id)];
  }, [activePost, posts]);
  const profileHandle = payload ? normalizeInstagramHandle(payload.profile.username) : "";

  return (
    <div className="cp-instagram-module">
      <header className="cp-instagram-appbar">
        <button type="button" className="cp-instagram-nav-btn" onClick={activePost ? () => setSelectedPostId(null) : onBack} aria-label="返回">
          <ChevronLeft size={23} strokeWidth={2.4} />
        </button>
        <div className="cp-instagram-header-stack">
          <div className="cp-instagram-header-title">{activePost ? "貼文" : payload?.headerTitle || "Instagram"}</div>
          <div className="cp-instagram-header-subtitle">{activePost ? profileHandle.replace(/^@/, "") : payload ? profileHandle : "個人檔案"}</div>
        </div>
        <div className="cp-appbar-actions">
          {!activePost && (
            <>
              <button type="button" className="cp-instagram-nav-btn" onClick={handleRefresh} disabled={loading} aria-label="重新整理">
                <RefreshCw size={16} strokeWidth={2.25} className={loading ? "cp-spin" : ""} />
              </button>
              <button type="button" className="cp-instagram-nav-btn" onClick={() => setConfirmClearOpen(true)} disabled={loading || !snapshot} aria-label="清除這頁內容">
                <Trash2 size={16} strokeWidth={2.15} />
              </button>
            </>
          )}
        </div>
      </header>

      {loading && (
        <div className="cp-refresh-indicator cp-refresh-indicator--floating" aria-live="polite">
          <span className="cp-refresh-indicator-text">正在重新整理 Instagram</span>
          <span className="cp-refresh-indicator-dots" aria-hidden="true">
            <i></i><i></i><i></i>
          </span>
        </div>
      )}

      <div ref={listRef} className={`cp-instagram-body ${activePost ? "cp-instagram-body--feed" : ""}`}>
        {!loaded && <div className="cp-instagram-status">正在同步主頁...</div>}

        {loaded && !payload && !loading && (
          <div className="cp-instagram-status cp-empty-copy">
            <EmptyMark aria-hidden="true" className="cp-empty-mark" size={39} strokeWidth={1.15} />
            <p>還沒有Instagram內容</p>
            <span className="cp-instagram-hint">{CHECKPHONE_EMPTY_HINT}</span>
          </div>
        )}

        {error ? (
          <CheckPhoneDebugErrorCard
            onRetry={handleRefresh}
            title="暫時無法解析 Instagram 內容。"
            error={error}
            debugParseMode={debugParseMode}
            debugParseError={debugParseError}
            debugNormalizeError={debugNormalizeError}
            debugRawOutput={debugRawOutput}
            debugSanitizedOutput={debugSanitizedOutput}
          />
        ) : null}

        {payload && !activePost && (
          <>
            <section className="cp-instagram-profile-card">
              <div className="cp-instagram-profile-top">
                <div className="cp-instagram-profile-avatar">{getInstagramInitial(payload.profile.name)}</div>
                <div className="cp-instagram-profile-stats">
                  <div><strong>{posts.length}</strong><span>貼文</span></div>
                  <div><strong>{formatCount(payload.profile.followerCount)}</strong><span>粉絲</span></div>
                  <div><strong>{formatCount(payload.profile.followingCount)}</strong><span>追蹤中</span></div>
                </div>
              </div>
              <div className="cp-instagram-profile-main">
                <h3>{payload.profile.name}</h3>
                <span>{profileHandle}</span>
                <p><CheckPhoneBilingualText text={payload.profile.bio} tone="instagram" /></p>
              </div>
              <div className="cp-instagram-profile-actions">
                <button aria-hidden="true" tabIndex={-1} data-cp-deco="" type="button">編輯個人檔案</button>
                <button aria-hidden="true" tabIndex={-1} data-cp-deco="" type="button">分享個人檔案</button>
              </div>
              <div className="cp-instagram-highlight-strip" aria-label="精選限時動態">
                {highlights.slice(0, 5).map((highlight) => (
                  <button key={highlight.id} type="button" className="cp-instagram-highlight-item" onClick={() => setSelectedHighlightId(highlight.id)}>
                    <span>{highlight.coverIcon}</span>
                    <small>{highlight.title}</small>
                  </button>
                ))}
              </div>
              <div className="cp-instagram-profile-tabs">
                <span className="is-active"><Grid3X3 size={17} strokeWidth={2.15} /></span>
                <span><Clapperboard size={17} strokeWidth={2.15} /></span>
                <span><UserRound size={17} strokeWidth={2.15} /></span>
              </div>
            </section>

            <div data-cp-list="" className="cp-instagram-grid">
              {posts.map((post) => (
                <button key={post.id} type="button" className="cp-instagram-tile" onClick={() => setSelectedPostId(post.id)}>
                  <div className="cp-instagram-tile-cover">{post.coverIcon}</div>
                  <span className="cp-instagram-tile-caption">{post.imageDescription || post.location || ""}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {payload && activePost && (
          <section className="cp-instagram-feed" aria-label="Instagram 貼文">
            {feedPosts.map((post) => (
              <article key={post.id} className="cp-instagram-feed-post">
                <div className="cp-instagram-post-head">
                  <div className="cp-instagram-post-avatar">{getInstagramInitial(payload.profile.name)}</div>
                  <div className="cp-instagram-post-author">
                    <strong>
                      {payload.profile.name}
                      <span>{post.location || profileHandle}</span>
                    </strong>
                  </div>
                  <MoreHorizontal size={19} strokeWidth={2.2} />
                </div>
                <div className="cp-instagram-post-visual">
                  <span className="cp-instagram-post-icon">{post.coverIcon}</span>
                  {post.imageDescription ? <span className="cp-instagram-post-description">{post.imageDescription}</span> : null}
                </div>
                <div className="cp-instagram-post-actions">
                  <button aria-hidden="true" tabIndex={-1} data-cp-deco="" type="button" aria-label="按讚"><Heart size={23} strokeWidth={2.25} /><span>{formatCount(post.likeCount)}</span></button>
                  <button type="button" onClick={() => setCommentSheetPostId(post.id)} aria-label="留言"><MessageCircle size={23} strokeWidth={2.25} /><span>{formatCount(post.commentCount)}</span></button>
                  <button aria-hidden="true" tabIndex={-1} data-cp-deco="" type="button" aria-label="分享"><Send size={22} strokeWidth={2.2} /><span>{formatCount(post.shareCount)}</span></button>
                  <button aria-hidden="true" tabIndex={-1} data-cp-deco="" type="button" aria-label="儲存"><Bookmark size={23} strokeWidth={2.25} /></button>
                </div>
                <div className="cp-instagram-post-copy">
                  <strong>{formatCount(post.likeCount)} 個讚</strong>
                  <p>
                    <b>{payload.profile.name}</b>{" "}
                    <CheckPhoneBilingualText text={post.caption} tone="instagram" variant="inline" />
                  </p>
                  <button type="button" onClick={() => setCommentSheetPostId(post.id)}>
                    {post.commentCount <= post.comments.length
                      ? `查看全部 ${post.comments.length} 則留言`
                      : post.comments.length ? `查看其中 ${post.comments.length} 則留言` : "查看留言"}
                  </button>
                  <time>{formatInstagramRelativeTime(post.createdAt)}</time>
                </div>
              </article>
            ))}
          </section>
        )}
      </div>

      {commentSheetPost && (
        <InstagramCommentSheet
          topic={commentSheetPost.imageDescription || commentSheetPost.location || "留言"}
          ownerName={payload?.profile.name || ""}
          comments={commentSheetPost.comments}
          onClose={() => setCommentSheetPostId(null)}
        />
      )}

      {selectedHighlight && (
        <div className="cp-instagram-story-backdrop" onClick={() => setSelectedHighlightId(null)}>
          <section className="cp-instagram-story-viewer" onClick={(event) => event.stopPropagation()} aria-label="精選限時動態">
            <div className="cp-instagram-story-progress" aria-hidden="true"><span /></div>
            <div className="cp-instagram-story-head">
              <div className="cp-instagram-story-avatar">{selectedHighlight.coverIcon}</div>
              <div>
                <strong>{selectedHighlight.title}</strong>
                <span>{profileHandle}</span>
              </div>
              <button type="button" onClick={() => setSelectedHighlightId(null)} aria-label="關閉精選動態">
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>
            <div className="cp-instagram-story-content">
              <span className="cp-instagram-story-icon">{selectedHighlight.coverIcon}</span>
              <h3>{selectedHighlight.title}</h3>
              <p><CheckPhoneBilingualText text={selectedHighlight.description} tone="instagram" /></p>
            </div>
          </section>
        </div>
      )}

      {confirmClearOpen && (
        <ConfirmDialog
          title="清空 Instagram 內容？"
          message="確認後會清空目前 Instagram 快取。之後重新整理時，不會再帶入舊 Instagram 內容。"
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
