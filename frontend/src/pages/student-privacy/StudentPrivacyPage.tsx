import { useCallback, useEffect, useState } from "react";
import { Alert, App, Button, Card, Popconfirm, Space, Spin, Tag, Typography } from "antd";
import { SafetyCertificateOutlined, StopOutlined } from "@ant-design/icons";
import { useAuthStorePersisted } from "../../auth/useAuthStorePersisted";
import {
  PRIVACY_LEVEL_OPTIONS,
  privacyApi,
  type PrivacyLevel,
  type PrivacyView,
} from "./privacy.api";

const { Text, Title } = Typography;

/** 档位选中/未选中卡片样式（对应原型 P12 choice-card / sel） */
function choiceStyle(selected: boolean): React.CSSProperties {
  return {
    border: `1px solid ${selected ? "#0369a1" : "#e2e8f0"}`,
    borderRadius: 8,
    padding: "14px 16px",
    cursor: "pointer",
    background: selected ? "#f0f9ff" : "#fff",
    boxShadow: selected ? "0 0 0 2px rgba(3,105,161,0.12)" : "none",
    transition: "all .15s ease",
  };
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("zh-CN", { hour12: false });
}

/**
 * P12 隐私设置（对应原型 #page-student-privacy，T07 / F2-2）：
 *  - 三档隐私档位（对企业可见 / 仅就业办可见 / 完全隐私）保存与生效；
 *    非「对企业可见」不参与匹配、不对企业展示；
 *  - 数据授权与撤回入口：简历信息授权（= 对企业可见）与营销类通知单独授权。
 * 路由（协调会话接线）：/student/privacy（STUDENT 角色）。
 */
export function StudentPrivacyPage() {
  const [view, setView] = useState<PrivacyView | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<PrivacyLevel | null>(null);
  const hydrated = useAuthStorePersisted();
  const { message, modal } = App.useApp();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await privacyApi.get();
      setView(res.data);
      setSelected(res.data.privacyLevel);
    } catch {
      // 请求错误由 axios 拦截器统一提示
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    void load();
  }, [hydrated, load]);

  const apply = (latest: PrivacyView, tip: string) => {
    setView(latest);
    setSelected(latest.privacyLevel);
    message.success(tip);
  };

  /** 保存三档隐私档位；非「对企业可见」时确认匹配影响 */
  const saveLevel = () => {
    if (!selected || selected === view?.privacyLevel) return;
    const doSave = async () => {
      setSaving(true);
      try {
        const res = await privacyApi.updateLevel(selected);
        apply(res.data, "隐私设置已保存，匹配结果已实时重算");
      } catch {
        // 保存失败：请求错误由 axios 拦截器统一提示
      } finally {
        setSaving(false);
      }
    };
    if (selected !== "VISIBLE_TO_ENTERPRISE") {
      modal.confirm({
        title:
          selected === "PRIVATE"
            ? "切换为「完全隐私」？"
            : "切换为「仅就业办可见」？",
        content: "保存后你的简历将立即退出匹配，并不再向企业展示（历史投递不受影响）。",
        okText: "确认保存",
        cancelText: "取消",
        onOk: () => doSave(),
      });
      return;
    }
    void doSave();
  };

  /** 简历信息授权 / 撤回（撤回需二次确认） */
  const toggleConsent = async () => {
    if (!view) return;
    try {
      if (view.resumeInfoConsent) {
        const res = await privacyApi.withdrawConsent();
        apply(res.data, "已撤回简历信息授权，已退出匹配并停止对企业展示");
      } else {
        const res = await privacyApi.grantConsent();
        apply(res.data, "已授权简历信息对企业可见，并参与匹配推荐");
      }
    } catch {
      // 请求错误由 axios 拦截器统一提示
    }
  };

  /** 营销类通知授权 / 撤回（需单独明示选择） */
  const toggleMarketing = async () => {
    if (!view) return;
    try {
      const res = await privacyApi.updateMarketing(!view.marketingOptIn);
      apply(
        res.data,
        res.data.marketingOptIn ? "已同意营销类通知" : "已撤回营销类通知授权",
      );
    } catch {
      // 请求错误由 axios 拦截器统一提示
    }
  };

  if (!hydrated || (loading && !view)) {
    return (
      <div style={{ display: "flex", justifyContent: "center", paddingTop: 120 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (!view) {
    return (
      <Card>
        <Text type="secondary">隐私设置加载失败，请刷新重试</Text>
      </Card>
    );
  }

  const dirty = selected !== null && selected !== view.privacyLevel;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <Title level={4} style={{ margin: 0, color: "#0c4a6e" }}>
          隐私设置
        </Title>
        <Text type="secondary">你掌握信息可见范围，切换后匹配结果实时重算</Text>
      </div>

      <Alert
        type="info"
        showIcon
        message="根据《个人信息保护法》要求，简历向企业展示需授权。未授权时简历不参与企业匹配。"
      />

      <Card title="简历可见范围" styles={{ header: { fontSize: 15 } }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: 16,
          }}
        >
          {PRIVACY_LEVEL_OPTIONS.map((opt) => (
            <div
              key={opt.value}
              style={choiceStyle(selected === opt.value)}
              onClick={() => setSelected(opt.value)}
              role="radio"
              aria-checked={selected === opt.value}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 500 }}>
                <span
                  style={{
                    width: 14,
                    height: 14,
                    borderRadius: "50%",
                    border: `2px solid ${selected === opt.value ? "#0369a1" : "#cbd5e1"}`,
                    background: selected === opt.value ? "#0369a1" : "transparent",
                    boxShadow: selected === opt.value ? "inset 0 0 0 3px #fff" : "none",
                    flexShrink: 0,
                  }}
                />
                {opt.label}
                {view.privacyLevel === opt.value && <Tag color="blue">当前</Tag>}
              </div>
              <div style={{ fontSize: 12, color: "#64748b", marginTop: 8 }}>{opt.description}</div>
            </div>
          ))}
        </div>
        <div style={{ textAlign: "right", marginTop: 16 }}>
          <Space>
            {view.resumeInfoConsent && (
              <Text type="secondary" style={{ fontSize: 12 }}>
                当前状态：企业可见并参与匹配
              </Text>
            )}
            <Button
              type="primary"
              disabled={!dirty}
              loading={saving}
              onClick={saveLevel}
            >
              保存设置
            </Button>
          </Space>
        </div>
      </Card>

      <Card title="数据授权管理" styles={{ header: { fontSize: 15 } }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            paddingBlock: 12,
            borderBottom: "1px solid #f1f5f9",
            flexWrap: "wrap",
          }}
        >
          <div>
            <b>简历信息授权</b>
            <div style={{ fontSize: 12, color: "#64748b" }}>
              授权求职简历用于企业匹配与岗位推荐；撤回后立即退出匹配
              <div style={{ marginTop: 4 }}>
                授权状态：{view.resumeInfoConsent ? "已授权" : "未授权"} · 最近更新：
                {formatDateTime(view.updatedAt)}
              </div>
            </div>
          </div>
          {view.resumeInfoConsent ? (
            <Popconfirm
              title="确认撤回简历信息授权？"
              description="撤回后简历将立即退出匹配，不再向企业展示；就业办仍可查看。"
              okText="确认撤回"
              cancelText="取消"
              onConfirm={() => void toggleConsent()}
            >
              <Button icon={<StopOutlined />} danger>
                撤回授权
              </Button>
            </Popconfirm>
          ) : (
            <Button type="primary" icon={<SafetyCertificateOutlined />} onClick={() => void toggleConsent()}>
              授权企业可见
            </Button>
          )}
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            paddingBlock: 12,
            flexWrap: "wrap",
          }}
        >
          <div>
            <b>营销类通知</b>
            <div style={{ fontSize: 12, color: "#64748b" }}>
              需单独明示授权，可随时撤回
              <div style={{ marginTop: 4 }}>
                授权状态：{view.marketingOptIn ? "已授权" : "未授权"} · 授权时间：
                {formatDateTime(view.marketingOptInAt)}
              </div>
            </div>
          </div>
          <Button
            icon={view.marketingOptIn ? <StopOutlined /> : <SafetyCertificateOutlined />}
            danger={view.marketingOptIn}
            onClick={() => void toggleMarketing()}
          >
            {view.marketingOptIn ? "撤回授权" : "同意授权"}
          </Button>
        </div>
      </Card>
    </div>
  );
}
