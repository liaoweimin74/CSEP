import { api } from "../../api/client";

// ---------------------------------------------------------------------------
// 学生隐私设置（T07 / F2-2 / 原型 P12）数据契约（与后端 PrivacyView 一致）
// ---------------------------------------------------------------------------

/** 隐私档位（与后端 PrivacyLevel 枚举一致） */
export type PrivacyLevel = "VISIBLE_TO_ENTERPRISE" | "ADMIN_ONLY" | "PRIVATE";

export interface PrivacyView {
  privacyLevel: PrivacyLevel;
  privacyLevelLabel: string;
  /** 简历信息授权：仅对企业可见（明示授权）时为 true */
  resumeInfoConsent: boolean;
  marketingOptIn: boolean;
  marketingOptInAt: string | null;
  notifyInApp: boolean;
  notifyEmail: boolean;
  notifySms: boolean;
  updatedAt: string;
}

/** 三档选项文案（与原型 P12 choice-card 一致） */
export const PRIVACY_LEVEL_OPTIONS: Array<{
  value: PrivacyLevel;
  label: string;
  description: string;
}> = [
  {
    value: "VISIBLE_TO_ENTERPRISE",
    label: "对企业可见",
    description: "学籍简历对企业可见，参与双向匹配与推荐",
  },
  {
    value: "ADMIN_ONLY",
    label: "仅就业办可见",
    description: "仅就业办可查看，不参与企业匹配",
  },
  {
    value: "PRIVATE",
    label: "完全隐私",
    description: "不向任何企业展示，不参与匹配",
  },
];

export function privacyLevelLabel(value: string): string {
  return PRIVACY_LEVEL_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

// ---------------------------------------------------------------------------
// API 调用（隐私档位 + 数据授权与撤回）
// ---------------------------------------------------------------------------

export const privacyApi = {
  /** 当前隐私设置（档位 + 简历信息授权 + 营销通知授权） */
  get: () => api.get<PrivacyView>("/students/me/privacy"),

  /** 保存隐私档位（三档任一切换，保存后匹配与展示即时生效） */
  updateLevel: (privacyLevel: PrivacyLevel) =>
    api.put<PrivacyView>("/students/me/privacy", { privacyLevel }),

  /** 简历信息授权（明示授权 → 对企业可见，参与匹配并展示给企业） */
  grantConsent: () => api.post<PrivacyView>("/students/me/privacy/consent/grant"),

  /** 撤回简历信息授权（→ 仅就业办可见，退出匹配、停止对企业展示） */
  withdrawConsent: () => api.post<PrivacyView>("/students/me/privacy/consent/withdraw"),

  /** 营销类通知授权 / 撤回（需单独明示选择） */
  updateMarketing: (marketingOptIn: boolean) =>
    api.put<PrivacyView>("/students/me/privacy/marketing", { marketingOptIn }),
};
