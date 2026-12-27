import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, Card, Col, Empty, List, Row, Space, Spin, Statistic, Tag, Typography } from "antd";
import { fetchPublishedTrendReport, fetchPublishedTrendReports } from "../../api/analytics";
import type { TrendReportDetail, TrendReportItem } from "../../api/analytics";
import {
  buildReportHighlights,
  formatPublishedAt,
  formatPublishedDateTime,
  formatReportScope,
  pickLatestPublishedReport,
} from "../student-trend/trendReport.helpers";

const { Paragraph, Text, Title } = Typography;

/**
 * P17 就业早知道（#student-early；F12 全员就业指导）——F12-03 趋势报告查看部分：
 * 展示最新已发布趋势报告亮点与历史报告入口，详情跳转 P17b 学生端趋势报告列表页。
 * 学生端只读 status=PUBLISHED 报告，仅聚合内容与 AI 摘要，无个人信息。
 */
export function StudentEarlyPage() {
  const [reports, setReports] = useState<TrendReportItem[]>([]);
  const [highlight, setHighlight] = useState<TrendReportDetail | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const published = await fetchPublishedTrendReports();
      setReports(published);
      const latest = pickLatestPublishedReport(published);
      if (latest) setHighlight(await fetchPublishedTrendReport(latest.id));
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <Spin />;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <Title level={4} style={{ marginBottom: 4 }}>
          就业早知道
        </Title>
        <Text type="secondary">分年级就业指导：行业趋势摘要与历届去向概览（聚合统计）</Text>
      </div>

      <Alert
        type="info"
        showIcon
        message="就业趋势报告仅包含聚合统计与 AI 摘要，不含任何个人信息与明细数据。"
      />

      {highlight ? (
        <Card
          title={highlight.title}
          extra={
            <Space>
              <Tag>{highlight.graduationYear} 届</Tag>
              <Tag color="green">已发布</Tag>
              <Link to={`/student/trend-reports?id=${highlight.id}`}>查看完整趋势报告 →</Link>
            </Space>
          }
        >
          <Row gutter={16}>
            {buildReportHighlights(highlight.statistics.kpi).map((item) => (
              <Col key={item.label} span={6}>
                <Statistic title={item.label} value={item.value} suffix={item.suffix} />
              </Col>
            ))}
          </Row>
          <Paragraph style={{ marginTop: 16, marginBottom: 8 }}>
            {highlight.aiSummary ?? "（本期报告未生成 AI 摘要，仅展示统计口径。）"}
          </Paragraph>
          <Text type="secondary">发布时间：{formatPublishedDateTime(highlight.publishedAt)}</Text>
        </Card>
      ) : (
        <Card>
          <Empty description="暂无已发布的就业趋势报告" />
        </Card>
      )}

      <Card title="已发布趋势报告">
        {reports.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无历史报告" />
        ) : (
          <List
            dataSource={reports}
            renderItem={(r) => (
              <List.Item
                actions={[
                  <Link key="detail" to={`/student/trend-reports?id=${r.id}`}>
                    查看详情
                  </Link>,
                ]}
              >
                <List.Item.Meta
                  title={
                    <Space>
                      <span>{r.title}</span>
                      <Tag style={{ marginInlineEnd: 0 }}>{r.graduationYear} 届</Tag>
                    </Space>
                  }
                  description={
                    <Space direction="vertical" size={0}>
                      <Text type="secondary">范围：{formatReportScope(r)}</Text>
                      <Text type="secondary">发布时间：{formatPublishedAt(r.publishedAt)}</Text>
                    </Space>
                  }
                />
              </List.Item>
            )}
          />
        )}
      </Card>
    </div>
  );
}
