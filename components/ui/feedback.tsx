"use client";

import type { ReactNode } from "react";
import { AlertCircle, Check, Info, type LucideIcon } from "lucide-react";

/** 跟第一行字對齊的圖示：容器跟字同一個行高，圖示對著字的中心，換幾行、放大字級都一樣 */
export function LineIcon({ icon: Icon, className, strokeWidth, size = 16 }: { icon: LucideIcon; className?: string; strokeWidth?: number; size?: number }) {
  return <span className={className ? `ui-line-icon ${className}` : "ui-line-icon"} aria-hidden="true"><Icon size={size} strokeWidth={strokeWidth} /></span>;
}

/* ── Alert ── */
export type AlertVariant = "default" | "success" | "danger" | "warning" | "info";
const ALERT_ICONS: Record<AlertVariant, LucideIcon> = { default: Info, info: Info, success: Check, warning: AlertCircle, danger: AlertCircle };

/** 警告框：圖示、間距、換行都在這裡，各頁只給文字。title 是比較醒目的第一行 */
export function Alert({
  variant = "default",
  title,
  children,
  className,
  role,
}: {
  variant?: AlertVariant;
  title?: string;
  children: ReactNode;
  className?: string;
  role?: "alert" | "status" | "note";
}) {
  const cls = ["ui-alert"];
  if (className) cls.push(className);
  return (
    <div className={cls.join(" ")} data-variant={variant !== "default" ? variant : undefined} role={role}>
      <LineIcon icon={ALERT_ICONS[variant]} />
      <div className="ui-alert-body">
        {title && <strong>{title}</strong>}
        {children}
      </div>
    </div>
  );
}

/* ── Progress Bar ── */
export function ProgressBar({
  value,
  max = 100,
  className,
  color,
}: {
  value: number;
  max?: number;
  className?: string;
  color?: string;
}) {
  const pct = Math.min(100, Math.max(0, (value / max) * 100));
  return (
    <div className={`ui-progress-track ${className ?? ""}`} data-ui="progress">
      <div
        className="ui-progress-fill"
        style={{ width: `${pct}%`, background: color }}
      />
    </div>
  );
}
