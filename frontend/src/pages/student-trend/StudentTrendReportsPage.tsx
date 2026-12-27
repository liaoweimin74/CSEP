import { useCallback, useEffect, useState } from "react";
import { Card, Col, Empty, Row, Space, Spin, Statistic, Tag, Typography } from "antd";
import { fetchPublishedTrendReport, fetchPublishedTrendReports } from "../../api/analytics";
import type { TrendReportDetail, TrendReportItem } from "../../api/analytics";
import { SimpleChart } from "../../components/charts/SimpleChart";

const { Paragraph, Text } = Typography;

/**
 * 学生端已发布趋势报告（F11-09 发布闭环 / F12-03 数据授权展示边界）：
 * 仅可见 status=PUBLISHED 的报告（含只读统计快照与 AI 摘要），不含明细数据。
 */
export function StudentTrendReportsPage() {
  const [reports, setReports] = useState<TrendReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<TrendReportDetail | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setReports(await fetchPublishedTrendReports());
    } catch {
      // 拦截器提示
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (id: string) => {
    try {
      setDetail(await fetchPublishedTrendReport(id));
    } catch {
      // 拦截器提示
    }
  };

  if (loading) return <Spin />;

  if (detail) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <Card
          title={detail.title}
          extra={
            <Space>
              <Tag>{detail.graduationYear} 届</Tag>
              <Tag color="green">已发布</Tag>
              <button
                onClick={() => setDetail(null)}
                style={{ border: "none", background: "none", color: "#0369a1", cursor: "pointer", padding: 0 }}
              >
                返回列表
              </button>
            </Space>
          }
        >
          <Paragraph>{detail.aiSummary}</Paragraph>
          <Text type="secondary">发布时间：{detail.publishedAt?.slice(0, 16).replace("T", " ") ?? "—"}</Text>
        </Card>

        <Row gutter={16}>
          <Col span={6}>
            <Card size="small">
              <Statistic title="统计人数" value={detail.statistics.kpi.total} />
            </Card>
          </Col>
          <Col span={6}>
            <Card size="small">
              <Statistic title="就业率" value={detail.statistics.kpi.employmentRate} suffix="%" />
            </Card>
          </Col>
          <Col span={6}>
            <Card size="small">
              <Statistic title="升学率" value={detail.statistics.kpi.furtherStudyRate} suffix="%" />
            </Card>
          </Col>
          <Col span={6}>
            <Card size="small">
              <Statistic title="待就业率" value={detail.statistics.kpi.unemployedRate} suffix="%" />
            </Card>
          </Col>
        </Row>

        <Row gutter={16}>
          <Col span={12}>
            <Card size="small" title="去向分布">
              {detail.statistics.destinationDistribution.length ? (
                <SimpleChart
                  type="doughnut"
                  labels={detail.statistics.destinationDistribution.map((d) => d.name)}
                  datasets={[{ label: "人数", data: detail.statistics.destinationDistribution.map((d) => d.count) }]}
                />
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
              )}
            </Card>
          </Col>
          <Col span={12}>
            <Card size="small" title="行业分布 Top10">
              {detail.statistics.industryDistribution.length ? (
                <SimpleChart
                  type="bar"
                  labels={detail.statistics.industryDistribution.slice(0, 10).map((d) => d.name)}
                  datasets={[{ label: "人数", data: detail.statistics.industryDistribution.slice(0, 10).map((d) => d.count) }]}
                />
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
              )}
            </Card>
          </Col>
        </Row>

        <Card size="small" title="逐年趋势">
          {detail.statistics.yearlyTrend.length ? (
            <SimpleChart
              type="line"
              labels={detail.statistics.yearlyTrend.map((t) => `${t.year}届`)}
              datasets={[
                { label: "就业率%", data: detail.statistics.yearlyTrend.map((t) => t.employmentRate) },
                { label: "升学率%", data: detail.statistics.yearlyTrend.map((t) => t.furtherStudyRate) },
              ]}
            />
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
          )}
        </Card>
      </div>
    );
  }

  return (
    <Row gutter={[16, 16]}>
      {reports.length === 0 && (
        <Col span={24}>
          <Card>
            <Empty description="暂无已发布的就业趋势报告" />
          </Card>
        </Col>
      )}
      {reports.map((r) => (
        <Col key={r.id} span={8}>
          <Card
            hoverable
            title={r.title}
            onClick={() => void openDetail(r.id)}
            extra={<Tag>{r.graduationYear} 届</Tag>}
          >
            <Space direction="vertical" size={4}>
              <Text type="secondary">
                范围：{r.colleges.length || r.majors.length ? [...r.colleges, ...r.majors].join("、") : "全校"}
              </Text>
              <Text type="secondary">发布时间：{r.publishedAt?.slice(0, 10) ?? "—"}</Text>
              <Text type="secondary">
                AI 摘要：{r.aiSource === "AI" ? "AI 生成" : "统计口径说明"}
              </Text>
            </Space>
          </Card>
        </Col>
      ))}
    </Row>
  );
}
