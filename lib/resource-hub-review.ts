// lib/resource-hub-review.ts
// 資源集市稽核（管理中心用）：把 share 倉庫的待審投稿（open PR）拉下來，
// 在應用內預覽與通過/拒絕。前端直連 GitHub API，許可權由 GitHub 服務端裁決——
// token 沒有倉庫寫許可權時合併/關閉會被 403，介面偽造無意義。

import { clipText } from "./clip-text";
import { loadResourceHubSource, purgeShareIndexCache } from "./resource-hub-client";
import { loadUploadConfig } from "./resource-hub-upload";

const GH_API = "https://api.github.com";
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif)$/i;
const TEXT_PREVIEW_MAX = 1500;

export type ShareSubmission = {
    number: number;
    title: string;
    body: string;
    author: string;
    createdAt: string;
};

export type ShareSubmissionFile = {
    path: string;
    size: number;
    /** 圖片：data URL 直接預覽 */
    imageDataUrl?: string;
    /** 文本：截斷預覽 */
    textPreview?: string;
    /** 太大或無法解碼時的佔位說明 */
    note?: string;
};

function getReviewAuth(): { token: string; owner: string; repo: string } {
    const token = loadUploadConfig().githubToken.trim();
    if (!token) throw new Error("請先在資源集市設定（標題欄 ⚙）裡填入你的 GitHub Token");
    const source = loadResourceHubSource();
    return { token, owner: source.owner, repo: source.repo };
}

async function gh<T>(token: string, method: string, url: string, body?: unknown): Promise<T> {
    const res = await fetch(url.startsWith("http") ? url : `${GH_API}${url}`, {
        method,
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        const message = (data as { message?: string })?.message || `GitHub API ${res.status}`;
        const error = new Error(res.status === 403 || res.status === 404 ? `沒有權限或投稿不存在（${message}）` : message);
        throw Object.assign(error, { status: res.status });
    }
    return data as T;
}

function previewText(text: string): string {
    return clipText(text, TEXT_PREVIEW_MAX) + (text.length > TEXT_PREVIEW_MAX ? "\n…（已截斷）" : "");
}

function decodeBase64Utf8(b64: string): string {
    const clean = b64.replace(/\s/g, "");
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
}

export async function listShareSubmissions(): Promise<ShareSubmission[]> {
    const { token, owner, repo } = getReviewAuth();
    type Pull = { number: number; title: string; body?: string | null; user?: { login?: string } | null; created_at: string };
    const pulls: Pull[] = [];
    // 這一頁滿了才問下一頁
    for (let page = 1; page <= 20; page++) {
        const list = await gh<Pull[]>(token, "GET", `/repos/${owner}/${repo}/pulls?state=open&per_page=50${page > 1 ? `&page=${page}` : ""}`);
        pulls.push(...list);
        if (list.length < 50) break;
    }
    return pulls.map(pr => ({
        number: pr.number,
        title: (pr.title || "").replace(/^投稿[:：]\s*/, ""),
        body: pr.body || "",
        author: pr.user?.login || "unknown",
        createdAt: pr.created_at,
    }));
}

export async function fetchShareSubmissionFiles(prNumber: number): Promise<ShareSubmissionFile[]> {
    const { token, owner, repo } = getReviewAuth();
    type PullFile = { filename: string; contents_url: string; status: string };
    const files: PullFile[] = [];
    // GitHub 最多給 3000 個檔案；這一頁滿了才問下一頁
    for (let page = 1; page <= 30; page++) {
        const list = await gh<PullFile[]>(
            token, "GET", `/repos/${owner}/${repo}/pulls/${prNumber}/files?per_page=100${page > 1 ? `&page=${page}` : ""}`);
        files.push(...list);
        if (list.length < 100) break;
    }

    const result: ShareSubmissionFile[] = [];
    for (const file of files) {
        const entry: ShareSubmissionFile = { path: file.filename, size: 0 };
        if (file.status === "removed") {
            entry.note = "這次投稿會刪除這個檔案";
            result.push(entry);
            continue;
        }
        try {
            const blob = await gh<{ content?: string; encoding?: string; size?: number }>(token, "GET", file.contents_url);
            entry.size = blob.size ?? 0;
            if (blob.size === 0) {
                entry.note = "空檔案";
            } else if (blob.encoding === "base64" && blob.content) {
                if (IMAGE_EXT_RE.test(file.filename)) {
                    const ext = file.filename.split(".").pop()!.toLowerCase().replace("jpg", "jpeg");
                    entry.imageDataUrl = `data:image/${ext};base64,${blob.content.replace(/\s/g, "")}`;
                } else {
                    const text = decodeBase64Utf8(blob.content);
                    entry.textPreview = previewText(text);
                }
            } else {
                entry.note = `檔案較大（${Math.round(entry.size / 1024)}KB），請到 GitHub 檢視`;
            }
        } catch {
            entry.note = "內容預覽失敗";
        }
        result.push(entry);
    }
    return result;
}

// ── 自動稽核開關 ──
// 開關存在資源倉庫的 _config.json 裡：寫它需要倉庫寫許可權，所以"只有倉庫
// 所有者能開"是 GitHub 服務端在裁決，前端偽造管理員身份沒有任何用。

const CONFIG_FILE = "_config.json";

/** 當前 token 對資源倉庫有沒有寫許可權（決定要不要顯示自動稽核開關） */
export async function canManageShareRepo(): Promise<boolean> {
    try {
        const { token, owner, repo } = getReviewAuth();
        const info = await gh<{ permissions?: { push?: boolean } }>(token, "GET", `/repos/${owner}/${repo}`);
        return info.permissions?.push === true;
    } catch {
        return false;
    }
}

export async function fetchAutoApprove(): Promise<boolean> {
    const { token, owner, repo } = getReviewAuth();
    try {
        const file = await gh<{ content?: string }>(token, "GET", `/repos/${owner}/${repo}/contents/${CONFIG_FILE}`);
        const cfg = JSON.parse(decodeBase64Utf8(file.content || "")) as { autoApprove?: boolean };
        return cfg?.autoApprove === true;
    } catch {
        // 沒配置過/讀不到，一律按關閉處理
        return false;
    }
}

/** 寫開關。沒有倉庫寫許可權的人會被 GitHub 擋在 403。 */
export async function setAutoApprove(enabled: boolean): Promise<void> {
    const { token, owner, repo } = getReviewAuth();
    let sha: string | undefined;
    let current: Record<string, unknown> = {};
    let file: { sha?: string; content?: string } | null = null;
    try {
        file = await gh<{ sha?: string; content?: string }>(token, "GET", `/repos/${owner}/${repo}/contents/${CONFIG_FILE}`);
    } catch (error) {
        // 只有「檔案不存在」算首次寫入；其他讀取失敗一律不寫，免得蓋掉原設定
        if ((error as { status?: number }).status !== 404) throw error;
    }
    if (file) {
        sha = file.sha;
        let parsed: unknown = null;
        try { parsed = JSON.parse(decodeBase64Utf8(file.content || "")); } catch { /* 下面統一報錯 */ }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error(`自動審核的設定檔讀不出來，沒有做任何改動。請到 GitHub 檢查 ${CONFIG_FILE}`);
        }
        current = parsed as Record<string, unknown>;
    }
    const body = JSON.stringify({ ...current, autoApprove: enabled }, null, 2);
    const content = btoa(unescape(encodeURIComponent(body)));
    await gh(token, "PUT", `/repos/${owner}/${repo}/contents/${CONFIG_FILE}`, {
        // 帶 [skip-index] 免得為一個開關白跑一次索引重建
        message: `${enabled ? "開啟" : "關閉"}自動稽核 [skip-index]`,
        content,
        ...(sha ? { sha } : {}),
    });
}

/** 通過並上架（合併 PR），並強刷索引的 CDN 快取讓新資源儘快可見。 */
/**
 * 審完順手刪掉 PR 的頭分支（submit/claim 這類機器人開的臨時分支）。
 * GitHub 的"自動刪分支"只覆蓋合併的 PR，關閉的不管；這裡統一兜底。
 * 盡力而為：分支已刪/許可權不夠都不影響稽核結果本身。
 */
async function deletePrHeadBranch(prNumber: number): Promise<void> {
    try {
        const { token, owner, repo } = getReviewAuth();
        const pr = await gh<{ head?: { ref?: string; repo?: { full_name?: string } } }>(
            token, "GET", `/repos/${owner}/${repo}/pulls/${prNumber}`);
        const ref = pr.head?.ref || "";
        // 只刪本倉庫內、機器人臨時分支形態的頭分支；跨倉 PR / main 一律不碰
        if (pr.head?.repo?.full_name !== `${owner}/${repo}`) return;
        if (!/^(submit|claim)\//.test(ref)) return;
        await gh(token, "DELETE", `/repos/${owner}/${repo}/git/refs/heads/${ref.split("/").map(encodeURIComponent).join("/")}`);
    } catch { /* 盡力而為 */ }
}

export async function approveShareSubmission(prNumber: number): Promise<void> {
    const { token, owner, repo } = getReviewAuth();
    await gh(token, "PUT", `/repos/${owner}/${repo}/pulls/${prNumber}/merge`, { merge_method: "merge" });
    await deletePrHeadBranch(prNumber);
    // 索引由資源倉庫的 Actions 在合併後重建（約 1 分鐘），這裡先把 CDN 快取清掉
    setTimeout(() => purgeShareIndexCache(loadResourceHubSource()), 90_000);
    purgeShareIndexCache(loadResourceHubSource());
}

/**
 * 管理員刪除已上架資源（下架）：遞迴刪除該路徑下的所有檔案並直接提交預設分支。
 * 需要有倉庫寫許可權的 token；普通使用者 token 會被 GitHub 403。
 */
export async function deleteShareEntry(entryPath: string): Promise<void> {
    const { token, owner, repo } = getReviewAuth();
    const encode = (p: string) => p.split("/").map(encodeURIComponent).join("/");

    const removeFile = async (path: string, sha: string) => {
        await gh(token, "DELETE", `/repos/${owner}/${repo}/contents/${encode(path)}`, {
            message: `下架：${path}`,
            sha,
        });
    };

    const removePath = async (path: string): Promise<void> => {
        const info = await gh<Array<{ path: string; sha: string; type: string }> | { path: string; sha: string; type: string }>(
            token, "GET", `/repos/${owner}/${repo}/contents/${encode(path)}`);
        if (Array.isArray(info)) {
            for (const item of info) {
                if (item.type === "dir") await removePath(item.path);
                else await removeFile(item.path, item.sha);
            }
        } else {
            await removeFile(info.path, info.sha);
        }
    };

    await removePath(entryPath);
}

/** 拒絕（關閉 PR，可選留言讓投稿人看到理由）。 */
export async function rejectShareSubmission(prNumber: number, reason?: string): Promise<void> {
    const { token, owner, repo } = getReviewAuth();
    const trimmed = reason?.trim();
    if (trimmed) {
        await gh(token, "POST", `/repos/${owner}/${repo}/issues/${prNumber}/comments`, { body: `稽核未通過：${trimmed}` });
    }
    await gh(token, "PATCH", `/repos/${owner}/${repo}/pulls/${prNumber}`, { state: "closed" });
    await deletePrHeadBranch(prNumber);
}

// ── 找回作品申請（特殊 PR：分支上只有證明材料，稽核=改寫 .owner，絕不合並）──

export const SHARE_CLAIM_TITLE_PREFIX = "【找回申請】";

export type ShareClaimInfo = {
    entryPath: string;
    ownerHash: string;
    nickname: string;
    /** 證明材料在私有保管庫裡的編號與倉庫（早期申請可能沒有） */
    claimId?: string;
    vaultRepo?: string;
};

/** 從投稿列表裡識別找回申請並解析後設資料；不是找回申請返回 null */
export function parseShareClaim(submission: ShareSubmission): ShareClaimInfo | null {
    if (!submission.title.startsWith(SHARE_CLAIM_TITLE_PREFIX)) return null;
    // 資源標題裡常有空格，必須取整行（\S+ 會在第一個空格截斷，曾寫錯過路徑）
    // 冒號後只吃同一行的空白（[^\S\r\n]），欄位留空才不會把下一行吃進來
    const entryPath = submission.body.match(/^資源路徑[:：][^\S\r\n]*(.+?)[^\S\r\n]*$/m)?.[1];
    const ownerHash = submission.body.match(/^新鑰匙指紋[:：][^\S\r\n]*([0-9a-f]{64})/m)?.[1];
    const nickname = submission.body.match(/^申請人[:：][^\S\r\n]*(.*)$/m)?.[1]?.trim() || "匿名";
    const claimId = submission.body.match(/^申請編號[:：][^\S\r\n]*(\S+)/m)?.[1];
    const vaultRepo = submission.body.match(/^證明倉庫[:：][^\S\r\n]*([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/m)?.[1];
    return entryPath && ownerHash ? { entryPath, ownerHash, nickname, claimId, vaultRepo } : null;
}

/**
 * 讀取找回申請的證明材料：存在私有保管庫裡，只有管理員的 token 打得開。
 * 早期申請（證明直接放在 PR 分支上）沒有保管庫資訊，回落到讀 PR 檔案。
 */
export async function fetchClaimProofFiles(prNumber: number, claim: ShareClaimInfo): Promise<ShareSubmissionFile[]> {
    if (!claim.claimId || !claim.vaultRepo) return fetchShareSubmissionFiles(prNumber);
    const { token } = getReviewAuth();
    const [vaultOwner, vaultRepo] = claim.vaultRepo.split("/");
    const encode = (p: string) => p.split("/").map(encodeURIComponent).join("/");
    const dir = `找回申請/${claim.claimId}`;
    const listing = await gh<Array<{ path: string; name: string; size: number; type: string }>>(
        token, "GET", `/repos/${vaultOwner}/${vaultRepo}/contents/${encode(dir)}`);
    const result: ShareSubmissionFile[] = [];
    for (const item of listing.filter(f => f.type === "file")) {
        const entry: ShareSubmissionFile = { path: item.name, size: item.size };
        try {
            const blob = await gh<{ content?: string; encoding?: string }>(
                token, "GET", `/repos/${vaultOwner}/${vaultRepo}/contents/${encode(item.path)}`);
            if (item.size === 0) {
                entry.note = "空檔案";
            } else if (blob.encoding === "base64" && blob.content) {
                if (IMAGE_EXT_RE.test(item.name)) {
                    const ext = item.name.split(".").pop()!.toLowerCase().replace("jpg", "jpeg");
                    entry.imageDataUrl = `data:image/${ext};base64,${blob.content.replace(/\s/g, "")}`;
                } else {
                    const text = decodeBase64Utf8(blob.content);
                    entry.textPreview = previewText(text);
                }
            } else {
                entry.note = `檔案較大（${Math.round(item.size / 1024)}KB），請到保管庫倉庫檢視`;
            }
        } catch {
            entry.note = "內容預覽失敗";
        }
        result.push(entry);
    }
    return result;
}

/**
 * 通過找回：用管理員 token 把該資源的 .owner 改寫成申請人的鑰匙指紋，
 * 然後關閉申請 PR（證明材料永不進入 main）。索引重建後申請人裝置自動認領回資源。
 */
export async function approveShareClaim(prNumber: number, claim: ShareClaimInfo): Promise<void> {
    const { token, owner, repo } = getReviewAuth();
    const encode = (p: string) => p.split("/").map(encodeURIComponent).join("/");
    const ownerFile = `${claim.entryPath}/.owner`;
    let sha: string | undefined;
    try {
        const info = await gh<{ sha?: string }>(token, "GET", `/repos/${owner}/${repo}/contents/${encode(ownerFile)}`);
        sha = info.sha;
    } catch { /* 老資源可能沒有 .owner，直接新建 */ }
    await gh(token, "PUT", `/repos/${owner}/${repo}/contents/${encode(ownerFile)}`, {
        message: `找回作品：${claim.entryPath} 所有權重綁（申請 #${prNumber}）`,
        content: btoa(claim.ownerHash),
        ...(sha ? { sha } : {}),
    });
    // 留言只是善意通知，token 缺 Issues 許可權時不能拖垮整個通過流程
    try {
        await gh(token, "POST", `/repos/${owner}/${repo}/issues/${prNumber}/comments`, {
            body: "✅ 找回申請已通過，作品所有權已綁定到申請人的攤主鑰匙。索引重建後（約 1 分鐘）在原裝置開啟資源集市即可恢復管理權限。",
        });
    } catch { /* 盡力而為 */ }
    await gh(token, "PATCH", `/repos/${owner}/${repo}/pulls/${prNumber}`, { state: "closed" });
    await deletePrHeadBranch(prNumber);
    // 索引由 Actions 在 .owner 提交後重建，先清一次 CDN 快取，稍後再清一次兜底
    setTimeout(() => purgeShareIndexCache(loadResourceHubSource()), 90_000);
    purgeShareIndexCache(loadResourceHubSource());
}
