/**
 * 通知渠道发送结果（F9-02 邮件 / F9-03 短信通道统一口径）。
 *
 * - SENT：通道已尝试发送且成功；
 * - FAILED：通道已尝试发送但失败（errorMessage 记录原因，落 notifications.errorMessage 便于追踪）；
 * - SKIPPED：未尝试发送（通道未配置 / 接收方缺地址 / 偏好关闭），只记日志、不落库、不报错。
 */
export type ChannelSendStatus = 'SENT' | 'FAILED' | 'SKIPPED';

export interface ChannelSendResult {
  status: ChannelSendStatus;
  /** FAILED 时的失败原因；SENT / SKIPPED 可省略 */
  errorMessage?: string;
}
