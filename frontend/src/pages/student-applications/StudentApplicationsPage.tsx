import { useCallback, useEffect, useState } from "react";
import {
  App,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Pagination,
  Popconfirm,
  Space,
  Spin,
  Steps,
  Table,
  Tabs,
  Tag,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { DownloadOutlined, EyeOutlined, ReloadOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { applicationApi } from "../../api/application";
import {
  APPLICATION_STATUS_META,
  STUDENT_STATUS_TABS,
  applicationStatusLabel,
  isActiveApplication,
  type StudentApplicationDetail,
  type StudentApplicationItem,
  type StudentApplicationList,
} from "../../api/application";
import { EMPLOYMENT_TYPE_LABELS, formatSalary } from "../../api/job";

const { Text, Title } = Typography;

const PAGE_SIZE = 10;

/** 状态时间线展示（Steps 按 statusHistory 顺序排列，末位为当前状态） */

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  return value.slice(0, 19).replace("T", " ");
}

/**
 * P16 投递管理（对应原型 #page-student-applications，T15；F2-5 投递管理）：
 * - 状态 Tab（全部/已投递/已查看/面试邀约/已录用/已拒绝/已撤销）筛选投递记录；
 * - 表格列：岗位、企业、投递时间、当前状态、操作（查看详情 / 撤销）；
 * - 「查看详情」抽屉：状态时间线（Steps）+ 岗位信息 + 匹配度快照 + 附件下载；
 * - 撤销仅对进行中的投递（已投递/已查看/面试邀约/已录用）开放，撤销后可重投。
 */
export function StudentApplicationsPage() {
  const navigate = useNavigate();
  const { message } = App.useApp();

  const [tab, setTab] = useState<"ALL" | keyof typeof APPLICATION_STATUS_META>("ALL");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<StudentApplicationList>({
    total: 0,
    page: 1,
    pageSize: PAGE_SIZE,
    items: [],
  });
  const [loading, setLoading] = useState(false);

  // 详情抽屉
  const [detail, setDetail] = useState<StudentApplicationDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string | number> = { page, pageSize: PAGE_SIZE };
      if (tab !== "ALL") params.status = tab;
      const { data: res } = await applicationApi.listMine(params);
      setData(res);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setLoading(false);
    }
  }, [page, tab]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (id: string) => {
    setDetailOpen(true);
    setDetailLoading(true);
    try {
      const { data: res } = await applicationApi.mineDetail(id);
      setDetail(res);
    } catch {
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const withdraw = async (id: string) => {
    setWithdrawingId(id);
    try {
      await applicationApi.withdraw(id);
      void message.success("投递已撤销，可重新投递该岗位");
      setDetailOpen(false);
      await load();
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setWithdrawingId(null);
    }
  };

  const downloadAttachment = (url: string | null | undefined) => {
    if (url) window.open(url, "_blank");
  };

  const columns: ColumnsType<StudentApplicationItem> = [
    {
      title: "岗位",
      dataIndex: ["job", "title"],
      render: (_, record) => (
        <div>
          <div style={{ fontWeight: 600, color: "#0c4a6e" }}>{record.job.title}</div>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {formatSalary(record.job.salaryMin, record.job.salaryMax)} ·{" "}
            {record.job.city ?? record.job.location}
          </Text>
        </div>
      ),
    },
    { title: "企业", dataIndex: ["job", "companyName"], width: 160 },
    {
      title: "投递时间",
      dataIndex: "createdAt",
      width: 150,
      render: (v: string) => <Text type="secondary">{formatDateTime(v)}</Text>,
    },
    {
      title: "匹配度",
      dataIndex: "matchScoreSnapshot",
      width: 90,
      render: (v: number | null) =>
        v == null ? <Text type="secondary">-</Text> : <b style={{ color: "#0369a1" }}>{Math.round(v)}%</b>,
    },
    {
      title: "当前状态",
      dataIndex: "status",
      width: 110,
      render: (status: keyof typeof APPLICATION_STATUS_META) => (
        <Tag color={APPLICATION_STATUS_META[status].color} style={{ marginInlineEnd: 0 }}>
          {APPLICATION_STATUS_META[status].label}
        </Tag>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 170,
      render: (_, record) => (
        <Space size={4}>
          <Button size="small" icon={<EyeOutlined />} onClick={() => void openDetail(record.id)}>
            查看
          </Button>
          {isActiveApplication(record.status) && (
            <Popconfirm
              title="撤销后企业将不再看到进行中的投递，确定撤销？"
              okText="撤销"
              cancelText="取消"
              onConfirm={() => void withdraw(record.id)}
            >
              <Button size="small" danger loading={withdrawingId === record.id}>
                撤销
              </Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Title level={4} style={{ marginBottom: 4 }}>
          投递管理
        </Title>
        <Text type="secondary">跟踪你的投递状态与进度；状态变化将通过站内消息通知</Text>
      </div>

      <Card>
        <Space style={{ marginBottom: 16, width: "100%", justifyContent: "space-between" }} wrap>
          <Tabs
            activeKey={tab}
            onChange={(key) => {
              setTab(key as typeof tab);
              setPage(1);
            }}
            items={STUDENT_STATUS_TABS.map(({ key, label }) => ({ key, label }))}
            style={{ marginBottom: 0 }}
          />
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>
            刷新
          </Button>
        </Space>

        <Table
          rowKey="id"
          columns={columns}
          dataSource={data.items}
          loading={loading}
          pagination={false}
          locale={{ emptyText: <Empty description="暂无投递记录，去岗位库看看吧" /> }}
        />
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
          <Pagination
            current={data.page}
            pageSize={data.pageSize}
            total={data.total}
            showSizeChanger={false}
            showTotal={(t) => `共 ${t} 条`}
            onChange={(p) => setPage(p)}
          />
        </div>
      </Card>

      <Drawer
        title="投递详情"
        placement="right"
        width={520}
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        destroyOnClose
      >
        {detailLoading || !detail ? (
          <div style={{ display: "flex", justifyContent: "center", padding: 48 }}>
            <Spin />
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 16, fontWeight: 600 }}>{detail.job.title}</span>
                <Tag color={APPLICATION_STATUS_META[detail.status].color} style={{ marginInlineEnd: 0 }}>
                  {APPLICATION_STATUS_META[detail.status].label}
                </Tag>
              </div>
              <Text type="secondary">
                {detail.job.companyName} · 投递于 {formatDateTime(detail.createdAt)}
              </Text>
            </div>

            <Card size="small" title="状态时间线">
              <Steps
                direction="vertical"
                size="small"
                current={detail.statusHistory.length - 1}
                items={detail.statusHistory.map((e) => ({
                  title: applicationStatusLabel(e.status),
                  description: (
                    <div>
                      <div>{formatDateTime(e.at)}</div>
                      {e.note && (
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {e.note}
                        </Text>
                      )}
                    </div>
                  ),
                }))}
              />
            </Card>

            <Card size="small" title="岗位信息">
              <Descriptions column={2} size="small">
                <Descriptions.Item label="薪资">
                  {formatSalary(detail.job.salaryMin, detail.job.salaryMax)}
                </Descriptions.Item>
                <Descriptions.Item label="地点">{detail.job.city ?? detail.job.location}</Descriptions.Item>
                <Descriptions.Item label="工作性质">
                  {EMPLOYMENT_TYPE_LABELS[detail.job.employmentType as keyof typeof EMPLOYMENT_TYPE_LABELS] ??
                    detail.job.employmentType}
                </Descriptions.Item>
                <Descriptions.Item label="匹配度">
                  {detail.matchScoreSnapshot == null ? "-" : `${Math.round(detail.matchScoreSnapshot)}%`}
                </Descriptions.Item>
              </Descriptions>
              <Button
                type="link"
                size="small"
                style={{ paddingInlineStart: 0 }}
                onClick={() => navigate(`/jobs/${detail.job.id}`)}
              >
                查看岗位详情 →
              </Button>
            </Card>

            <Card size="small" title="随投递提交的附件简历">
              {detail.attachment ? (
                <Space direction="vertical" size={4}>
                  <Text>{detail.attachment.fileName}</Text>
                  <Button
                    size="small"
                    icon={<DownloadOutlined />}
                    disabled={!detail.attachment.url}
                    onClick={() => downloadAttachment(detail.attachment?.url)}
                  >
                    下载附件
                  </Button>
                </Space>
              ) : (
                <Text type="secondary">未携带附件简历</Text>
              )}
            </Card>
          </div>
        )}
      </Drawer>
    </div>
  );
}
