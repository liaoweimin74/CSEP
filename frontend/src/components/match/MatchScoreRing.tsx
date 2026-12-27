/**
 * 匹配度环形指示器（原型 P14 匹配分析 SVG 环，T14）：
 * 圆环进度 + 居中百分数，≥80 品牌蓝 / ≥60 亮蓝 / 其余灰，与列表进度条配色一致。
 */
import { matchScoreColor } from "./colors";

interface MatchScoreRingProps {
  /** 匹配度 0-100（数值口径，后端出参已数值化） */
  score: number;
  /** 直径（像素），默认 92（原型 P14 尺寸） */
  size?: number;
  /** 环宽（像素），默认按直径 6/80 比例缩放 */
  strokeWidth?: number;
  /** 是否在环心显示百分数（默认显示） */
  showText?: boolean;
}

export function MatchScoreRing({ score, size = 92, strokeWidth, showText = true }: MatchScoreRingProps) {
  const clamped = Math.max(0, Math.min(100, score));
  const stroke = strokeWidth ?? Math.max(4, Math.round((size / 80) * 6));
  // viewBox 80×80、r=32、周长≈201（与原型一致），按 size 等比缩放渲染
  const r = 32;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - clamped / 100);
  const color = matchScoreColor(clamped);
  const fontSize = Math.round((size / 80) * 17);

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 80 80"
      role="img"
      aria-label={`匹配度 ${Math.round(clamped)}%`}
    >
      <circle cx="40" cy="40" r={r} fill="none" stroke="#e2e8f0" strokeWidth={stroke} />
      <circle
        cx="40"
        cy="40"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        strokeLinecap="round"
        transform="rotate(-90 40 40)"
        style={{ transition: "stroke-dashoffset 0.4s ease" }}
      />
      {showText && (
        <text
          x="40"
          y="45"
          textAnchor="middle"
          fontSize={fontSize}
          fill="#0f172a"
          fontWeight={600}
          fontFamily="'Fira Code', ui-monospace, monospace"
        >
          {Math.round(clamped)}%
        </text>
      )}
    </svg>
  );
}
