import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, App, Button, Card, Col, Row, Slider, Space, Spin, Tag, Typography } from "antd";
import { SaveOutlined, ThunderboltOutlined } from "@ant-design/icons";
import { api } from "../../api/client";
import {
  MATCH_DIMENSIONS_META,
  computeSums,
  sameWeights,
  sumsTo100,
  type MatchDimensionKind,
  type MatchWeightConfig,
  type MatchWeightsPercent,
} from "../../api/match";

const { Title, Text } = Typography;

const KIND_TAG: Record<MatchDimensionKind, { label: string; color: string }> = {
  RULE: { label: "规则", color: "blue" },
  AI: { label: "AI", color: "green" },
};

/**
 * P44 匹配权重配置（对应原型 #page-admin-weights，F6-03/F6-08/F8-05）：
 * - 6 个维度权重滑杆（规则 4 维 + AI 语义 2 维），实时合计展示；
 * - 总和必须等于 100% 才可保存（前后端双重校验）；
 * - 系统预设一键套用（均衡 / 技能优先 / 学历专业优先）；
 * - 保存后由后端匹配任务异步全量重算（T13 接入执行）。
 */
export function AdminWeightsPage() {
  const [config, setConfig] = useState<MatchWeightConfig | null>(null);
  const [draft, setDraft] = useState<MatchWeightsPercent | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const { message } = App.useApp();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: res } = await api.get<MatchWeightConfig>("/match/weights");
      setConfig(res);
      setDraft(res.weights);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const sums = useMemo(() => (draft ? computeSums(draft) : null), [draft]);
  const dirty = !!config && !!draft && !sameWeights(config.weights, draft);
  const valid = !!draft && sumsTo100(draft);

  const applyPreset = (presetKey: string) => {
    const preset = config?.presets.find((p) => p.key === presetKey);
    if (!preset) return;
    setDraft(preset.weights);
    void message.info(`已套用预设「${preset.name}」，保存后生效`);
  };

  const save = async () => {
    if (!draft || !valid) return;
    setSaving(true);
    try {
      const { data: res } = await api.put<MatchWeightConfig>("/match/weights", {
        skill: draft.skill,
        educationMajor: draft.educationMajor,
        location: draft.location,
        salary: draft.salary,
        directionSemantic: draft.directionSemantic,
        experienceSemantic: draft.experienceSemantic,
      });
      setConfig(res);
      setDraft(res.weights);
      void message.success(res.message ?? "权重已保存");
    } catch {
      // 校验错误（总和≠100% 等）由拦截器统一提示
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div style={{ display: "flex", justifyContent: "center", padding: 64 }}>
        <Spin />
      </div>
    );
  }

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 16,
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <Title level={4} style={{ marginBottom: 4 }}>
            匹配权重配置
          </Title>
          <Text type="secondary">调整 6 个维度权重，保存后参与全量匹配计算（F6-1 混合模式：规则为主、AI 补充）</Text>
        </div>
        <Button
          type="primary"
          icon={<SaveOutlined />}
          loading={saving}
          disabled={!valid || !dirty}
          onClick={() => void save()}
        >
          保存并全量重算
        </Button>
      </div>

      <Row gutter={[16, 16]}>
        {/* 左：维度权重滑杆 */}
        <Col xs={24} lg={12}>
          <Card title="维度权重">
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              {MATCH_DIMENSIONS_META.map(({ key, label, kind, description }) => (
                <div key={key}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <Space size={6}>
                      <span style={{ color: "#334155" }}>{label}</span>
                      <Tag color={KIND_TAG[kind].color} style={{ marginInlineEnd: 0 }}>
                        {KIND_TAG[kind].label}
                      </Tag>
                    </Space>
                    <Text strong style={{ fontFamily: "monospace", fontSize: 16 }}>
                      {draft ? `${Math.round(draft[key])}%` : "-"}
                    </Text>
                  </div>
                  <Slider
                    min={0}
                    max={100}
                    step={1}
                    value={draft ? draft[key] : 0}
                    onChange={(v) =>
                      setDraft((prev) => (prev ? { ...prev, [key]: v } : prev))
                    }
                    aria-label={`${label}权重`}
                  />
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {description}
                  </Text>
                </div>
              ))}
            </div>
          </Card>
        </Col>

        {/* 右：权重说明（合计面板 + 预设，F6-03 实时总和展示） */}
        <Col xs={24} lg={12}>
          <Card title="权重说明">
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {sums && valid ? (
                <Alert
                  type="success"
                  showIcon
                  message="权重总和等于 100%，可以保存。"
                />
              ) : (
                <Alert
                  type="warning"
                  showIcon
                  message="所有维度权重之和必须等于 100%，当前无法保存。"
                />
              )}

              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>当前权重总和</span>
                <Text
                  strong
                  style={{
                    fontFamily: "monospace",
                    fontSize: 24,
                    color: valid ? "#16a34a" : "#dc2626",
                  }}
                >
                  {sums ? `${sums.total}%` : "-"}
                </Text>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>规则维度合计</span>
                <Text strong style={{ fontFamily: "monospace" }}>
                  {sums ? `${sums.rules}%` : "-"}
                </Text>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>AI 维度合计</span>
                <Text strong style={{ fontFamily: "monospace" }}>
                  {sums ? `${sums.semantic}%` : "-"}
                </Text>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>上次全量重算</span>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {config?.updatedAt ? config.updatedAt.slice(0, 16).replace("T", " ") : "未保存过"}
                </Text>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>最近保存人</span>
                <Text type="secondary">{config?.updatedByName ?? "-"}</Text>
              </div>

              <div style={{ borderTop: "1px solid #e2e8f0", paddingTop: 16 }}>
                <div style={{ marginBottom: 8 }}>
                  <Space size={6}>
                    <ThunderboltOutlined style={{ color: "#0369a1" }} />
                    <Text strong>系统预设</Text>
                  </Space>
                </div>
                <Space wrap>
                  {config?.presets.map((preset) => (
                    <Button
                      key={preset.key}
                      size="small"
                      type={config.presetKey === preset.key ? "primary" : "default"}
                      onClick={() => applyPreset(preset.key)}
                    >
                      {preset.name}
                    </Button>
                  ))}
                </Space>
                <Text
                  type="secondary"
                  style={{ fontSize: 12, display: "block", marginTop: 12 }}
                >
                  AI 维度得分由 T12 语义引擎计算（上线前按 0 分参与加权）；权重保存后全量重算由匹配任务异步执行。
                </Text>
              </div>
            </div>
          </Card>
        </Col>
      </Row>
    </div>
  );
}
