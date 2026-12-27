/**
 * 匹配度配色（T14）：与原型一致的品牌蓝梯度——
 * ≥80 高匹配（品牌蓝）/ ≥60 亮蓝 / 其余灰色；环形图与进度条共用。
 */
export function matchScoreColor(score: number): string {
  if (score >= 80) return "#0369a1";
  if (score >= 60) return "#0ea5e9";
  return "#94a3b8";
}
