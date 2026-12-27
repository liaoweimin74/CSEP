/**
 * 6 维度得分明细（T14，F6-4 可解释性）：
 * - 逐维展示：维度名（AI 维度带标签）+ 得分进度条 + 分值 + 权重；
 * - 逐维摘要与技能维度的命中/缺失标签（dimensionReasons JSONB 出参）；
 * - 规则维度品牌蓝、AI 语义维度紫色（与原型 dim-row 双色一致）。
 */
import { Progress, Space, Tag, Typography } from "antd";
import {
  MATCH_DIMENSIONS_META,
  type MatchDimension,
  type MatchDimensionsView,
  type MatchWeightsPercent,
} from "../../api/match";

const { Text } = Typography;

const RULE_COLOR = "#0369a1";
const AI_COLOR = "#7c3aed";

interface MatchDimensionPanelProps {
  dimensions: MatchDimensionsView;
  /** 计算时使用的权重快照（百分比口径）；传入时逐维展示「权重 x%」 */
  weights?: MatchWeightsPercent;
  /** 是否展示逐维摘要与命中/缺失标签（默认展示） */
  showReasons?: boolean;
}

export function MatchDimensionPanel({
  dimensions,
  weights,
  showReasons = true,
}: MatchDimensionPanelProps) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {MATCH_DIMENSIONS_META.map(({ key, label, kind }) => {
        const detail = dimensions[key as MatchDimension];
        if (!detail) return null;
        const color = kind === "AI" ? AI_COLOR : RULE_COLOR;
        return (
          <div key={key}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ width: 118, flexShrink: 0, color: "#64748b", fontSize: 13 }}>
                {label}
                {kind === "AI" && (
                  <Tag color="purple" style={{ marginInlineStart: 6, marginInlineEnd: 0, fontSize: 11, lineHeight: "16px" }}>
                    AI
                  </Tag>
                )}
              </span>
              <Progress
                percent={detail.score}
                showInfo={false}
                size={{ height: 6 }}
                strokeColor={color}
                trailColor="#e2e8f0"
                style={{ flex: 1, margin: 0, minWidth: 0 }}
              />
              <Space size={6} style={{ flexShrink: 0 }}>
                {weights && (
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    权重 {weights[key]}%
                  </Text>
                )}
                <span style={{ width: 30, textAlign: "right", fontWeight: 600, color, fontVariantNumeric: "tabular-nums" }}>
                  {detail.score}
                </span>
              </Space>
            </div>
            {showReasons && (
              <div style={{ marginInlineStart: 128, marginTop: 2 }}>
                {detail.summary && (
                  <Text type="secondary" style={{ fontSize: 12, display: "block" }}>
                    {detail.summary}
                  </Text>
                )}
                {(detail.matched?.length ?? 0) + (detail.missing?.length ?? 0) > 0 && (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                    {detail.matched?.map((tag) => (
                      <Tag key={`m-${tag}`} color="success" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                        ✓ {tag}
                      </Tag>
                    ))}
                    {detail.missing?.map((tag) => (
                      <Tag key={`x-${tag}`} style={{ marginInlineEnd: 0, fontSize: 11 }}>
                        ✗ {tag}
                      </Tag>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
