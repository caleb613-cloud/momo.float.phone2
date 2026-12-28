"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

/**
 * 渲染一張「掃碼/喚起支付」卡片。
 * 用於 AI/MCP 返回的、瀏覽器無法直接開啟的支付 scheme（如微信 Native 掃碼付
 * weixin://wxpay/bizpayurl?pr=xxx、支付寶 alipays://...）。
 * 同時給三條路：二維碼（另一臺裝置掃/長按識別）、在錢包中開啟（同機喚起，盡力而為）、複製支付碼。
 */
export function ScanPayCard({ url }: { url: string }) {
  // 都記著是哪一個網址的：換了支付對象，上一張二維碼和「已複製」不能留著
  const [code, setCode] = useState<{ url: string; qr: string } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState("");
  const [failedUrl, setFailedUrl] = useState("");
  const qr = code?.url === url ? code.qr : null;
  const copied = copiedUrl === url;
  const isAlipay = /^alipays?:/i.test(url);
  const wallet = isAlipay ? "支付寶" : "微信";

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(url, { width: 240, margin: 2 })
      .then((dataUrl) => { if (alive) setCode({ url, qr: dataUrl }); })
      .catch(() => { if (alive) setCode({ url, qr: "" }); });
    return () => { alive = false; };
  }, [url]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setFailedUrl("");
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl(""), 1500);
    } catch {
      setFailedUrl(url);
    }
  };

  return (
    <div className="scan-pay-card">
      <div className="scan-pay-title">{wallet}支付</div>
      {qr ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="scan-pay-qr" src={qr} alt={`${wallet}支付二維碼`} draggable={false} />
      ) : (
        <div className="scan-pay-qr scan-pay-qr-fallback">{qr === null ? "正在產生二維碼" : "二維碼生成失敗"}</div>
      )}
      {failedUrl === url
        ? <div className="scan-pay-hint" role="alert">這裡複製不了，改用上面的二維碼或「開啟{wallet}」</div>
        : <div className="scan-pay-hint">用另一臺裝置開啟{wallet}掃碼，或長按二維碼識別</div>}
      <div className="scan-pay-actions">
        <a className="scan-pay-btn scan-pay-btn-primary" href={url}>開啟{wallet}</a>
        <button type="button" className="scan-pay-btn" onClick={copy}>
          {copied ? "已複製" : "複製支付碼"}
        </button>
      </div>
    </div>
  );
}
