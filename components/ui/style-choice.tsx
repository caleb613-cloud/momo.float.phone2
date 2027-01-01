"use client";
import { APP_STYLES, type StyleApp } from "@/lib/app-styles";

/** 寫法選項，底下一句說明選到的那個：外觀交給各 App 自己的分段按鈕樣式（className、buttonClass） */
export function StyleChoice({ app, value, onChange, className, buttonClass, even, radio }: {
    app: StyleApp;
    /** 沒有值：選了好幾位、大家不一樣 */
    value: string | undefined;
    onChange: (id: string) => void;
    className: string;
    buttonClass?: string;
    even?: boolean;
    /** 那個 App 的分段按鈕是認 aria-checked 的 */
    radio?: boolean;
}) {
    const picked = APP_STYLES[app].styles.find(style => style.id === value);
    return (<>
        <div className={className} role={radio ? "radiogroup" : "group"} aria-label="寫法" data-even={even ? "true" : undefined}>
            {APP_STYLES[app].styles.map(style => (
                <button key={style.id} type="button" className={buttonClass} {...(radio ? { role: "radio", "aria-checked": style.id === value } : { "aria-pressed": style.id === value })} onClick={() => onChange(style.id)}>{style.label ?? style.name}</button>
            ))}
        </div>
        {picked && <p className="style-note" aria-live="polite">{picked.note}</p>}
    </>);
}
