// 微信接入：手機端輪詢暫停中，沒有雲端助手（也沒有本機助手同步）就不會有人回覆。
export const WEIXIN_NEEDS_CLOUD_MESSAGE = "要先部署微信雲端助手才會回覆";

/** 要顯示的原因；已部署雲端或用本機助手同步就回傳 null（維持原本顯示）。 */
export function weixinNoReplyReason(cloudDeployed: boolean, localSyncEnabled: boolean): string | null {
    return cloudDeployed || localSyncEnabled ? null : WEIXIN_NEEDS_CLOUD_MESSAGE;
}
