import { useCallback, useEffect, useMemo, useState } from "react";
import {
  App,
  Button,
  Card,
  Descriptions,
  Empty,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { CloudUploadOutlined, FileTextOutlined, StopOutlined } from "@ant-design/icons";
import {
  fetchTrendReport,
  fetchTrendReports,
  generateTrendReport,
  offlineTrendReport,
  publishTrendReport,
  updateTrendReport,
} from "../../api/analytics";
import type { TrendReportDetail, TrendReportItem } from "../../api/analytics";
import { SimpleChart } from "../../components/charts/SimpleChart";

const { Text, Paragraph } = Typography;

const STATUS_META: Record<string, { color: string; label: string }> = {
  DRAFT: { color: "default", label: "草稿" },
  PUBLISHED: { color: "green", label: "已发布" },
  OFFLINE: { color: "orange", label: "已下架" },
};

/**
 * P48 就业趋势报告（就业办，F11-08/09）：
 * - 按毕业年份（可选学院/专业范围）生成报告（统计快照 + AI 摘要，AI 不可用时降级）；
 * - 草稿预览/编辑（标题/摘要），发布 → 学生端可见；已发布可下架（原因留痕）。
 */
export function AdminTrendReportPage() {
  const [reports, setReports] = useState<TrendReportItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<TrendReportDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState("");
  const [editingSummary, setEditingSummary] = useState("");
  const [saving, setSaving] = useState(false);

  // 生成弹窗
  const [genOpen, setGenOpen] = useState(false);
  const [genYear, setGenYear] = useState<number>(2025);
  const [genColleges, setGenColleges] = useState<string[]>([]);
  const [genMajors, setGenMajors] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);

  // 下架弹窗
  const [offlineTarget, setOfflineTarget] = useState<TrendReportItem | null>(null);
  const [offlineReason, setOfflineReason] = useState("");

  const { message } = App.useApp();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setReports(await fetchTrendReports());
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
      const d = await fetchTrendReport(id);
      setDetail(d);
      setEditingTitle(d.title);
      setEditingSummary(d.aiSummary ?? "");
      setDetailOpen(true);
    } catch {
      // 拦截器提示
    }
  };

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      await generateTrendReport({
        graduationYear: genYear,
        colleges: genColleges.length ? genColleges : undefined,
        majors: genMajors.length ? genMajors : undefined,
      });
      message.success("报告已生成（草稿）");
      setGenOpen(false);
      void load();
    } catch {
      // 拦截器提示（无数据时报错）
    } finally {
      setGenerating(false);
    }
  };

  const handleSave = async () => {
    if (!detail) return;
    setSaving(true);
    try {
      const d = await updateTrendReport(detail.id, {
        title: editingTitle || undefined,
        aiSummary: editingSummary,
      });
      setDetail(d);
      message.success("已保存（版本 +1）");
      void load();
    } catch {
      // 拦截器提示
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    if (!detail) return;
    try {
      const d = await publishTrendReport(detail.id);
      setDetail(d);
      message.success("已发布，学生端可见");
      void load();
    } catch {
      // 拦截器提示
    }
  };

  const handleOffline = async () => {
    if (!offlineTarget) return;
    try {
      await offlineTrendReport(offlineTarget.id, offlineReason || undefined);
      message.success("已下架");
      setOfflineTarget(null);
      setOfflineReason("");
      if (detail?.id === offlineTarget.id) setDetailOpen(false);
      void load();
    } catch {
      // 拦截器提示
    }
  };

  const columns = useMemo<ColumnsType<TrendReportItem>>(
    () => [
      { title: "报告标题", dataIndex: "title", ellipsis: true },
      { title: "毕业年份", dataIndex: "graduationYear", width: 90 },
      {
        title: "范围",
        key: "scope",
        width: 220,
        ellipsis: true,
        render: (_, r) =>
          r.colleges.length || r.majors.length
            ? [...r.colleges, ...r.majors].join("、")
            : "全校",
      },
      {
        title: "状态",
        dataIndex: "status",
        width: 90,
        render: (s: string) => <Tag color={STATUS_META[s]?.color}>{STATUS_META[s]?.label ?? s}</Tag>,
      },
      { title: "版本", dataIndex: "version", width: 70 },
      {
        title: "AI 来源",
        dataIndex: "aiSource",
        width: 90,
        render: (v: string | null) => (v === "AI" ? <Tag color="purple">AI</Tag> : <Tag>统计降级</Tag>),
      },
      {
        title: "发布时间",
        dataIndex: "publishedAt",
        width: 140,
        render: (v: string | null) => v?.slice(0, 16).replace("T", " ") ?? "—",
      },
      {
        title: "操作",
        key: "actions",
        width: 220,
        render: (_, r) => (
          <Space size={4}>
            <Button size="small" icon={<FileTextOutlined />} onClick={() => void openDetail(r.id)}>
              预览
            </Button>
            {r.status !== "PUBLISHED" && (
              <Button
                size="small"
                type="primary"
                icon={<CloudUploadOutlined />}
                onClick={async () => {
                  try {
                    await publishTrendReport(r.id);
                    message.success("已发布");
                    void load();
                  } catch {
                    // 拦截器提示
                  }
                }}
              >
                发布
              </Button>
            )}
            {r.status === "PUBLISHED" && (
              <Button size="small" danger icon={<StopOutlined />} onClick={() => setOfflineTarget(r)}>
                下架
              </Button>
            )}
          </Space>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Card
        title="就业趋势报告"
        extra={
          <Button
            type="primary"
            onClick={() => {
              setGenYear(2025);
              setGenColleges([]);
              setGenMajors([]);
              setGenOpen(true);
            }}
          >
            生成报告
          </Button>
        }
      >
        <Table
          rowKey="id"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={reports}
          pagination={false}
          locale={{ emptyText: <Empty description="暂无报告，点击右上角生成" /> }}
        />
      </Card>

      {/* 生成弹窗 */}
      <Modal
        title="生成就业趋势报告"
        open={genOpen}
        onCancel={() => setGenOpen(false)}
        onOk={() => void handleGenerate()}
        confirmLoading={generating}
        okText="生成（草稿）"
      >
        <Space direction="vertical" style={{ width: "100%" }} size={12}>
          <div>
            <Text>毕业年份（必填）</Text>
            <InputNumber min={2000} max={2100} style={{ width: "100%", marginTop: 4 }} value={genYear} onChange={(v) => setGenYear(v ?? 2025)} />
          </div>
          <div>
            <Text type="secondary">学院范围（不选 = 全校）</Text>
            <Select
              mode="tags"
              style={{ width: "100%", marginTop: 4 }}
              placeholder="输入学院名称，回车确认"
              value={genColleges}
              onChange={setGenColleges}
            />
          </div>
          <div>
            <Text type="secondary">专业范围（不选 = 范围内全部专业）</Text>
            <Select
              mode="tags"
              style={{ width: "100%", marginTop: 4 }}
              placeholder="输入专业名称，回车确认"
              value={genMajors}
              onChange={setGenMajors}
            />
          </div>
          <Text type="secondary">
            生成内容：指标卡 + 分布图表 + 逐年趋势的统计快照，以及 AI 摘要（AI 服务未配置或失败时自动降级为统计口径说明）。
          </Text>
        </Space>
      </Modal>

      {/* 预览/编辑抽屉式弹窗 */}
      <Modal
        title={detail ? `${detail.title}（v${detail.version}）` : ""}
        open={detailOpen}
        width={860}
        onCancel={() => setDetailOpen(false)}
        footer={
          detail && (
            <Space>
              <Button onClick={() => setDetailOpen(false)}>关闭</Button>
              {detail.status !== "PUBLISHED" && (
                <Button type="primary" onClick={() => void handlePublish()}>
                  发布
                </Button>
              )}
              <Button loading={saving} onClick={() => void handleSave()}>
                保存修改
              </Button>
            </Space>
          )
        }
      >
        {detail ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="状态">
                <Tag color={STATUS_META[detail.status]?.color}>{STATUS_META[detail.status]?.label}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="毕业年份">{detail.graduationYear} 届</Descriptions.Item>
              <Descriptions.Item label="统计范围" span={2}>
                {detail.colleges.length || detail.majors.length ? [...detail.colleges, ...detail.majors].join("、") : "全校"}
              </Descriptions.Item>
              <Descriptions.Item label="AI 摘要来源" span={2}>
                {detail.aiSource === "AI" ? "AI 生成" : "统计降级（AI 不可用）"}
              </Descriptions.Item>
              {detail.offlineReason && (
                <Descriptions.Item label="下架原因" span={2}>
                  {detail.offlineReason}
                </Descriptions.Item>
              )}
            </Descriptions>

            <div>
              <Text type="secondary">报告标题</Text>
              <Input style={{ marginTop: 4 }} value={editingTitle} onChange={(e) => setEditingTitle(e.target.value)} />
            </div>
            <div>
              <Text type="secondary">AI 摘要（可编辑）</Text>
              <Input.TextArea
                rows={4}
                style={{ marginTop: 4 }}
                value={editingSummary}
                onChange={(e) => setEditingSummary(e.target.value)}
              />
            </div>

            <Card size="small" title="统计快照">
              <Space wrap>
                <Tag>总数 {detail.statistics.kpi.total}</Tag>
                <Tag color="blue">就业率 {detail.statistics.kpi.employmentRate}%</Tag>
                <Tag color="cyan">升学率 {detail.statistics.kpi.furtherStudyRate}%</Tag>
                <Tag color="orange">待就业率 {detail.statistics.kpi.unemployedRate}%</Tag>
              </Space>
            </Card>

            <Card size="small" title="去向分布">
              {detail.statistics.destinationDistribution.length ? (
                <SimpleChart
                  type="doughnut"
                  labels={detail.statistics.destinationDistribution.map((d) => d.name)}
                  datasets={[{ label: "人数", data: detail.statistics.destinationDistribution.map((d) => d.count) }]}
                  height={220}
                />
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
              )}
            </Card>

            <Card size="small" title="逐年趋势">
              {detail.statistics.yearlyTrend.length ? (
                <SimpleChart
                  type="line"
                  labels={detail.statistics.yearlyTrend.map((t) => `${t.year}届`)}
                  datasets={[
                    { label: "就业率%", data: detail.statistics.yearlyTrend.map((t) => t.employmentRate) },
                    { label: "升学率%", data: detail.statistics.yearlyTrend.map((t) => t.furtherStudyRate) },
                  ]}
                  height={220}
                />
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
              )}
            </Card>
          </div>
        ) : (
          <Spin />
        )}
      </Modal>

      {/* 下架弹窗 */}
      <Modal
        title="下架报告"
        open={!!offlineTarget}
        onCancel={() => setOfflineTarget(null)}
        onOk={() => void handleOffline()}
        okText="确认下架"
        okButtonProps={{ danger: true }}
      >
        <Paragraph>下架后学生端立即不可见，报告保留为「已下架」状态，可再次发布。</Paragraph>
        <Input.TextArea
          rows={2}
          placeholder="下架原因（留痕，选填）"
          value={offlineReason}
          onChange={(e) => setOfflineReason(e.target.value)}
        />
      </Modal>
    </div>
  );
}
