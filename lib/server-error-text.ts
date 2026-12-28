// 自己的伺服器回的英文代碼 → 看得懂的中文。模型服務商的錯誤用 explainProviderError，斷線用 connectionErrorText。

/** 站點沒設定雲端資料庫：公開共享的功能都不能用 */
export const CLOUD_NOT_SET_TEXT = "這個站點還沒設定雲端資料庫，共享功能暫時不能用";

const CODE_TEXT: Record<string, string> = {
  missing_supabase_env: CLOUD_NOT_SET_TEXT,
  mixology_missing_supabase_env: CLOUD_NOT_SET_TEXT,
  missing_required_custom_app_fields: "App 的必填資料沒填完，補上名稱和內容再試",
  missing_app_package_file: "沒有選到 App 檔案，重新選一次",
  missing_required_theater_fields: "必填資料沒填完，補上標題和內容再試",
  missing_required_game_fields: "遊戲的必填資料沒填完，補上名稱和內容再試",
  missing_required_comment_fields: "留言是空的，寫點內容再送出",
  missing_comment_body: "留言是空的，寫點內容再送出",
  missing_image_file: "沒有選到圖片，重新選一次",
  missing_name: "還沒填名稱，填好再試",
  missing_parts: "配方裡還沒有酒材，加一樣再試",
  too_many_parts: "放進配方的酒材太多，拿掉一些再試",
  too_many_parts_in_kind: "同一類的酒材放太多，拿掉一些再試",
  invalid_part: "有一樣酒材的資料不完整，拿掉或重放再試",
  invalid_builtin_part: "有一樣內建酒材認不出來，拿掉或重放再試",
  missing_api_key: "還沒填 API Key，填好再試",
  invalid_voice_id: "聲音代號格式不對，檢查一下再試",
  missing_audio: "沒有選到錄音檔，重新選一次",
  invalid_audio_size: "錄音檔是空的或太大，換一個再試",
  upload_failed: "檔案沒傳上去，等一下再試",
  clone_failed: "聲音沒有複製成功，等一下再試",
  get_voice_failed: "聲音清單沒讀到，檢查 API Key 或等一下再試",
  upstream_not_json: "對方伺服器回的內容讀不懂，等一下再試",
  upstream_error: "對方伺服器出錯，等一下再試",
  upstream_unreachable: "連不上對方伺服器，等一下再試",
  invalid_ref: "Supabase 專案代號格式不對，檢查一下再試",
  missing_token: "還沒填 Access Token，填好再試",
  weixin_poll_paused: "微信收訊息目前暫停中",
  send_image_failed: "圖片沒傳出去，等一下再試",
  send_voice_failed: "語音沒傳出去，等一下再試",
  send_file_failed: "檔案沒傳出去，等一下再試",
  line_not_configured: "這個站點還沒設定 LINE",
  invalid_messages: "這則訊息的格式 LINE 不收",
  invalid_reply_token: "這則回覆已經過期，不能再送",
  line_api_error: "LINE 沒有收下這則訊息，等一下再試",
  line_queue_unavailable: "這個站點還沒設定好 LINE 的收件區",
  line_store_error: "LINE 的收件區暫時讀不到，等一下再試",
  content_unavailable: "這個檔案已經拿不到了",
  content_timeout: "檔案下載太久，等一下再試",
  too_large: "檔案太大，換小一點的再試",
  netease_proxy_disabled: "這個站點沒有開啟網易雲音樂連線",
};

function statusText(status: number): string {
  if (status === 401) return "登入已經失效，重新登入再試";
  if (status === 403) return "這個帳號沒有權限做這件事";
  if (status === 404) return "找不到這項內容，可能已經被刪掉";
  if (status === 408 || status === 504) return "伺服器太久沒有回應，等一下再試";
  if (status === 413) return "內容太大，縮小一點再試";
  if (status === 429) return "按得太快了，等一下再試";
  return status >= 500 ? "伺服器暫時出錯，等一下再試" : "這次沒有成功，再試一次";
}

/** 回應裡可能是一段 JSON，取出代碼 */
function errorCode(raw: string): string {
  if (!raw.startsWith("{")) return raw;
  try {
    const data = JSON.parse(raw) as { error?: unknown };
    return typeof data.error === "string" ? data.error.trim() : raw;
  } catch {
    return raw;
  }
}

/**
 * 中文說明照原樣回傳；認得的代碼翻成中文；認不得的依狀態說明，
 * 原本的代碼縮短放在後面，回報問題時才查得到。
 */
export function serverErrorText(error: unknown, status = 0): string {
  const raw = errorCode(typeof error === "string" ? error.trim() : "");
  if (/[\u4e00-\u9fff]/.test(raw)) return raw;
  if (Object.hasOwn(CODE_TEXT, raw)) return CODE_TEXT[raw];
  const code = /<[a-z!/]/i.test(raw) ? "" : raw.replace(/\s+/g, " ").slice(0, 80);
  const tail = [status ? String(status) : "", code].filter(Boolean).join("：");
  return `${statusText(status)}${tail ? `（${tail}）` : ""}`;
}
