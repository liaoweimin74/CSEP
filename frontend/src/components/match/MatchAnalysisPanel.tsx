/**
 * 匹配分析面板（T14，F6-3/F6-4）：匹配度环 + 6 维得分明细 + 匹配理由。
 * 学生端 P14 岗位详情与企业端 P24 匹配明细抽屉共用：
 * - 环形指示器 + 匹配档位（高度匹配 / 较为匹配 / 匹配度一般 / 匹配度偏低）；
 * - 6 维明细（规则 4 维 + AI 语义 2 维，含权重快照与逐维可解释摘要）；
 * - 匹配理由总述 + 语义降级提示（T12 fallback 时明示）。
 */
import { Alert, Typography } from "antd";
import type { MatchDetailResponse } from "../../api/match";
import { matchLevelLabel } from "../../api/match";
import { MatchDimensionPanel } from "./MatchDimensionPanel";
import { MatchScoreRing } from "./MatchScoreRing";
import { matchScoreColor } from "./colors";

const { Text } = Typography;

interface MatchAnalysisPanelProps {
  detail: MatchDetailResponse;
}

export function MatchAnalysisPanel({ detail }: MatchAnalysisPanelProps) {
  const level = matchLevelLabel(detail.matchScore);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
        <MatchScoreRing score={detail.matchScore} />
        <div>
          <Text strong style={{ fontSize: 16, color: matchScoreColor(detail.matchScore) }}>
            {level}
          </Text>
          <div style={{ marginTop: 2 }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              匹配度由规则 4 维 + AI 语义 2 维加权计算（算法 {detail.algorithmVersion}）
            </Text>
          </div>
          <div style={{ marginTop: 2 }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              计算时间：{detail.computedAt.slice(0, 16).replace("T", " ")}
            </Text>
          </div>
        </div>
      </div>

      <MatchDimensionPanel dimensions={detail.dimensions} weights={detail.weights} />

      {detail.semantic?.degraded && (
        <Alert
          type="warning"
          showIcon
          message={`AI 语义维度本次按规则分兜底计算${detail.semantic.degradeReason ? `：${detail.semantic.degradeReason}` : ""}`}
        />
      )}

      <Alert type="info" showIcon message={<span>匹配理由：{detail.reason}</span>} />
    </div>
  );
}
