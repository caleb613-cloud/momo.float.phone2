"use client";

import { explainGenerateError } from "@/lib/generate-error";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { ErrorText } from "@/components/ui/error-text";
import { explainProviderError } from "@/lib/provider-error-text";

type CheckPhoneDebugErrorCardProps = {
  title?: string;
  error: string;
  debugParseMode?: "raw" | "sanitized" | "failed" | null;
  debugParseError?: string | null;
  debugNormalizeError?: string | null;
  debugRawOutput?: string | null;
  debugSanitizedOutput?: string | null;
  /** 有給才放「重新生成」：關掉視窗，照剛剛那次再要一次 */
  onRetry?: () => void;
};

export function CheckPhoneDebugErrorCard({
  title,
  error,
  debugParseError,
  debugNormalizeError,
  debugRawOutput,
  debugSanitizedOutput,
  onRetry,
}: CheckPhoneDebugErrorCardProps) {
  const [open, setOpen] = useState(true);
  const [showReason, setShowReason] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const markerRef = useRef<HTMLSpanElement | null>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  const explained = useMemo(() => explainGenerateError(error, title), [error, title]);
  const reasonText = useMemo(() => {
    const rawOutput = debugRawOutput?.trim() || debugSanitizedOutput?.trim() || "";
    const normalizedError = error.replace(/\r\n/g, "\n").trim();
    const detailParts = [debugParseError, debugNormalizeError]
      .map((item) => item?.replace(/\r\n/g, "\n").trim() ?? "")
      .filter((item, index, items) => item && item !== normalizedError && items.indexOf(item) === index);
    const detail = detailParts.join("\n");
    const errorText = detail ? `${normalizedError}\n${detail}` : normalizedError;

    // 沒有收到內容（還沒送出就停了）、也沒有更多說明：不給一個空白的「AI 原始輸出」
    if (!rawOutput) return (explainProviderError(error) || detail || error.length > 120) ? `錯誤資訊：${errorText}` : "";
    return `錯誤資訊：${errorText}\nAI原始輸出：${rawOutput}`;
  }, [debugNormalizeError, debugParseError, debugRawOutput, debugSanitizedOutput, error]);

  useEffect(() => {
    setOpen(true);
    setShowReason(false);
    setCopied(false);
    setCopyFailed(false);
  }, [error, reasonText]);

  useEffect(() => {
    const target =
      markerRef.current?.closest<HTMLElement>('[class*="-module"]') ??
      markerRef.current?.closest<HTMLElement>(".phone-shell") ??
      document.body;
    setPortalTarget(target);
  }, []);

  async function handleCopy() {
    setCopyFailed(false);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(reasonText);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = reasonText;
        textarea.setAttribute("readonly", "true");
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        textarea.style.pointerEvents = "none";
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        const copiedFallback = document.execCommand("copy");
        document.body.removeChild(textarea);
        if (!copiedFallback) throw new Error("copy_failed");
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  }

  const dialog = open ? (
    <div className="modal-overlay" data-ui="modal" onClick={() => setOpen(false)}>
      <div
        className="modal-dialog cp-sync-error-dialog"
        data-ui="modal-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="modal-header-btn modal-header-btn-muted cp-sync-error-close"
          onClick={() => setOpen(false)}
          aria-label="關閉"
        >
          <X size={17} />
        </button>

        <div className="modal-header cp-sync-error-header" data-ui="modal-header">
          <h3 className="modal-title">{explained.title}</h3>
        </div>

        <div className="modal-body cp-sync-error-body" data-ui="modal-body">
          {!showReason ? <p className="mb-3"><ErrorText text={explained.text} comeBack /></p> : null}
          {onRetry ? (
            <button type="button" className="ui-btn ui-btn-primary" onClick={() => { setOpen(false); onRetry(); }}>
              重新生成
            </button>
          ) : null}
          {!reasonText ? null : !showReason ? (
            <button type="button" className={onRetry ? "ui-btn ui-btn-outline" : "ui-btn ui-btn-primary"} onClick={() => setShowReason(true)}>
              檢視原因
            </button>
          ) : (
            <>
              <div className="cp-sync-error-raw" role="region" aria-label="AI 原始輸出">
                <pre>{reasonText}</pre>
              </div>
              <button type="button" className="ui-btn ui-btn-outline cp-sync-error-copy" onClick={handleCopy}>
                {copied ? "已複製" : copyFailed ? "複製失敗" : "複製"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      <span ref={markerRef} hidden />
      {portalTarget && dialog ? createPortal(dialog, portalTarget) : null}
    </>
  );
}
