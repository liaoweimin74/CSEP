import { useEffect, useRef } from "react";
import { Chart, registerables } from "chart.js";

Chart.register(...registerables);

/**
 * Chart.js 轻封装（F11 分析页共用）：柱状 / 环形 / 折线 / 雷达。
 * 数据变化时整图重建（数据量小，避免增量更新复杂度）。
 */
export type SimpleChartType = "bar" | "doughnut" | "line" | "radar" | "pie";

export interface SimpleChartProps {
  type: SimpleChartType;
  labels: Array<string | number>;
  datasets: Array<{
    label: string;
    data: Array<number | null>;
    color?: string;
  }>;
  height?: number;
}

const PALETTE = [
  "#0369a1",
  "#0891b2",
  "#0d9488",
  "#16a34a",
  "#ca8a04",
  "#ea580c",
  "#dc2626",
  "#9333ea",
  "#2563eb",
  "#65a30d",
];

function withAlpha(color: string, alpha: number): string {
  const hex = color.replace("#", "");
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function SimpleChart({ type, labels, datasets, height = 260 }: SimpleChartProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    const datasetsWithColors = datasets.map((dataset, index) => {
      const color = dataset.color ?? PALETTE[index % PALETTE.length];
      if (type === "bar" || type === "line") {
        return {
          label: dataset.label,
          data: dataset.data,
          backgroundColor: type === "bar" ? color : withAlpha(color, 0.15),
          borderColor: color,
          borderWidth: 2,
          borderRadius: 4,
          tension: 0.35,
          fill: type === "line",
          pointRadius: 3,
        };
      }
      // doughnut/pie/radar
      return {
        label: dataset.label,
        data: dataset.data,
        backgroundColor: dataset.data.map((_, i) => PALETTE[i % PALETTE.length]),
        borderColor: "#fff",
        borderWidth: 1,
      };
    });

    const chart = new Chart(canvasRef.current, {
      type,
      data: { labels: labels.map(String), datasets: datasetsWithColors },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            display: type !== "bar" || datasets.length > 1,
            position: type === "doughnut" || type === "pie" ? "right" : "top",
          },
        },
        ...(type === "doughnut" || type === "pie" ? { cutout: type === "doughnut" ? "55%" : undefined } : {}),
      },
    });
    return () => chart.destroy();
  }, [type, labels, datasets]);

  return (
    <div style={{ position: "relative", height }}>
      <canvas ref={canvasRef} />
    </div>
  );
}
