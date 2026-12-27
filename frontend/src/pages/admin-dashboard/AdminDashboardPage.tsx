/**
 * F8-01 数据看板（原型 P40 / #admin-dashboard）：
 * - 指标卡：学生数、企业数、岗位数、投递数、匹配数、抓取成功率；
 * - 图表：投递趋势（折线）、匹配度分布（柱状）、岗位来源占比（饼图）、热门岗位方向（条形）；
 * - 近期动态列表（投递 / 审核日志 / 抓取日志）。
 * 数据源 GET /admin/dashboard（后端 T16）；图表用 Chart.js，与首页保持同一用法。
 */
import { useEffect, useRef, useState } from "react";
import { Alert, Card, Col, Row, Skeleton, Statistic, Tag, Typography } from "antd";
import {
  BankOutlined,
  FileDoneOutlined,
  ReadOutlined,
  RiseOutlined,
  SafetyOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import { Chart, registerables } from "chart.js";
import type { ChartConfiguration } from "chart.js";
import {
  ACTIVITY_TYPE_META,
  buildApplicationTrend,
  buildHotDirections,
  buildJobSourceDistribution,
  buildMatchScoreDistribution,
  fetchDashboardStats,
  formatActivityTime,
  formatCrawlSuccessRate,
} from "../../api/dashboard";
import type { DashboardStats } from "../../api/dashboard";

const { Text } = Typography;

Chart.register(...registerables);

const CHART_COLORS = ["#0369a1", "#0891b2", "#0ea5e9", "#38bdf8"];

/** 卡片内的图表画布（mount 时创建 Chart，unmount 时销毁） */
function ChartCanvas({
  height,
  build,
  deps,
}: {
  height: number;
  build: (canvas: HTMLCanvasElement) => ChartConfiguration;
  deps: unknown[];
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    const chart = new Chart(canvasRef.current, build(canvasRef.current));
    return () => chart.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return (
    <div style={{ position: "relative", height }}>
      <canvas ref={canvasRef} />
    </div>
  );
}

export function AdminDashboardPage() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchDashboardStats()
      .then((data) => {
        if (!cancelled) setStats(data);
      })
      .catch(() => {
        if (!cancelled) setError("看板数据加载失败，请稍后重试");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return <Alert type="error" showIcon message="加载失败" description={error} />;
  }
  if (!stats) {
    return <Skeleton active paragraph={{ rows: 10 }} />;
  }

  const { metrics } = stats;
  const trend = buildApplicationTrend(stats.applicationTrend);
  const matchDist = buildMatchScoreDistribution(stats.matchScoreDistribution);
  const sourceDist = buildJobSourceDistribution(stats.jobSourceDistribution);
  const hotDirections = buildHotDirections(stats.hotDirections);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* 指标卡 */}
      <Row gutter={[16, 16]}>
        <Col xs={12} lg={4}>
          <Card>
            <Statistic title="注册学生" value={metrics.students} prefix={<TeamOutlined />} />
          </Card>
        </Col>
        <Col xs={12} lg={4}>
          <Card>
            <Statistic title="入驻企业" value={metrics.enterprises} prefix={<BankOutlined />} />
          </Card>
        </Col>
        <Col xs={12} lg={4}>
          <Card>
            <Statistic title="岗位数" value={metrics.jobs} prefix={<ReadOutlined />} />
          </Card>
        </Col>
        <Col xs={12} lg={4}>
          <Card>
            <Statistic title="投递数" value={metrics.applications} prefix={<FileDoneOutlined />} />
          </Card>
        </Col>
        <Col xs={12} lg={4}>
          <Card>
            <Statistic title="匹配数" value={metrics.matches} prefix={<RiseOutlined />} />
          </Card>
        </Col>
        <Col xs={12} lg={4}>
          <Card>
            <Statistic
              title="抓取成功率"
              value={formatCrawlSuccessRate(metrics)}
              prefix={<SafetyOutlined />}
              suffix={
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {metrics.crawlFinishedRuns > 0
                    ? `${metrics.crawlSuccessRuns}/${metrics.crawlFinishedRuns}`
                    : "暂无记录"}
                </Text>
              }
            />
          </Card>
        </Col>
      </Row>

      {/* 图表 */}
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <Card title="投递趋势（近 14 天）">
            <ChartCanvas
              height={280}
              deps={[stats]}
              build={() => ({
                type: "line",
                data: {
                  labels: trend.labels,
                  datasets: [
                    {
                      label: "投递量",
                      data: trend.data,
                      borderColor: "#0369a1",
                      backgroundColor: "rgba(3, 105, 161, 0.12)",
                      fill: true,
                      tension: 0.3,
                    },
                  ],
                },
                options: {
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: { legend: { display: false } },
                },
              })}
            />
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card title="匹配度分布">
            <ChartCanvas
              height={280}
              deps={[stats]}
              build={() => ({
                type: "bar",
                data: {
                  labels: matchDist.labels,
                  datasets: [
                    { label: "匹配结果数", data: matchDist.data, backgroundColor: CHART_COLORS, borderRadius: 6 },
                  ],
                },
                options: {
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: { legend: { display: false } },
                },
              })}
            />
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card title="岗位来源占比">
            <ChartCanvas
              height={280}
              deps={[stats]}
              build={() => ({
                type: "pie",
                data: {
                  labels: sourceDist.labels,
                  datasets: [{ data: sourceDist.data, backgroundColor: sourceDist.colors }],
                },
                options: { responsive: true, maintainAspectRatio: false },
              })}
            />
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card title="热门岗位方向（学生求职意向 Top 8）">
            {hotDirections.labels.length === 0 ? (
              <Text type="secondary">暂无学生求职意向数据</Text>
            ) : (
              <ChartCanvas
                height={280}
                deps={[stats]}
                build={() => ({
                  type: "bar",
                  data: {
                    labels: hotDirections.labels,
                    datasets: [
                      { label: "意向人数", data: hotDirections.data, backgroundColor: "#0369a1", borderRadius: 6 },
                    ],
                  },
                  options: {
                    indexAxis: "y",
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                  },
                })}
              />
            )}
          </Card>
        </Col>
      </Row>

      {/* 近期动态 */}
      <Card title="近期动态">
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {stats.recentActivities.length === 0 && (
            <Text type="secondary">暂无近期动态</Text>
          )}
          {stats.recentActivities.map((item, index) => (
            <div
              key={`${item.type}-${item.at}-${index}`}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "8px 12px",
                border: "1px solid #e2e8f0",
                borderRadius: 8,
              }}
            >
              <Tag color={ACTIVITY_TYPE_META[item.type].color}>{ACTIVITY_TYPE_META[item.type].label}</Tag>
              <div style={{ flex: 1, minWidth: 0 }}>
                <Text strong>{item.title}</Text>
                {item.detail && (
                  <div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {item.detail}
                    </Text>
                  </div>
                )}
              </div>
              <Text type="secondary" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                {formatActivityTime(item.at)}
              </Text>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
