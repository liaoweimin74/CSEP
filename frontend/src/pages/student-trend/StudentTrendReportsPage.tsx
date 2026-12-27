import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Card, Col, Empty, Row, Space, Spin, Statistic, Tag, Typography } from "antd";
import { fetchPublishedTrendReport, fetchPublishedTrendReports } from "../../api/analytics";
import type { TrendReportDetail, TrendReportItem } from "../../api/analytics";
import { SimpleChart } from "../../components/charts/SimpleChart";
import {
  formatPublishedAt,
  formatPublishedDateTime,
  formatReportScope,
} from "./trendReport.helpers";

const { Paragraph, Text, Title } = Typography;

/**
 * P17b 学生端趋势报告列表（#student-reports；F11-09 发布闭环 / F12-03）：
 * 仅可见 status=PUBLISHED 的报告（含只读统计快照与 AI 摘要），不含明细数据；
 * 支持 ?id= 直达详情（P17 就业早知道等入口跳转）。
 */
export function StudentTrendReportsPage() {
  const [reports, setReports] = useState<TrendReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<TrendReportDetail | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const detailId = searchParams.get("id");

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

  const openDetail = useCallback(async (id: string) => {
    try {
      setDetail(await fetchPublishedTrendReport(id));
    } catch {
      // 拦截器提示
    }
  }, []);

  // 外部入口（P17 就业早知道）以 ?id= 直达报告详情
  useEffect(() => {
    if (detailId) void openDetail(detailId);
  }, [detailId, openDetail]);

  const backToList = () => {
    const params = new URLSearchParams(searchParams);
    params.delete("id");
    setSearchParams(params, { replace: true });
    setDetail(null);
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
                onClick={backToList}
                style={{ border: "none", background: "none", color: "#0369a1", cursor: "pointer", padding: 0 }}
              >
                返回列表
              </button>
            </Space>
          }
        >
          <Paragraph>{detail.aiSummary}</Paragraph>
          <Text type="secondary">发布时间：{formatPublishedDateTime(detail.publishedAt)}</Text>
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
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <Title level={4} style={{ marginBottom: 4 }}>
          就业趋势报告
        </Title>
        <Text type="secondary">就业办定期发布，内容为聚合统计与 AI 摘要，不含任何个人信息</Text>
      </div>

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
                <Text type="secondary">范围：{formatReportScope(r)}</Text>
                <Text type="secondary">发布时间：{formatPublishedAt(r.publishedAt)}</Text>
                <Text type="secondary">
                  AI 摘要：{r.aiSource === "AI" ? "AI 生成" : "统计口径说明"}
                </Text>
              </Space>
            </Card>
          </Col>
        ))}
      </Row>
    </div>
  );
}
