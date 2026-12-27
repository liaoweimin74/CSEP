import { useCallback, useEffect, useState } from "react";
import {
  App,
  Button,
  Card,
  Descriptions,
  Drawer,
  Input,
  Pagination,
  Segmented,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import {
  CheckOutlined,
  CloudUploadOutlined,
  EditOutlined,
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  StopOutlined,
} from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import type { JobOwnDetail, JobOwnItem, JobOwnList, JobOwnListQuery } from "../../api/job";
import {
  EDUCATION_LEVEL_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  JOB_STATUS_META,
  formatSalary,
  type JobStatus,
} from "../../api/job";

const { Text, Title } = Typography;

type StatusFilter = JobStatus | "ALL";

const STATUS_FILTERS: Array<{ value: StatusFilter; label: string }> = [
  { value: "ALL", label: "全部" },
  { value: "DRAFT", label: "草稿" },
  { value: "PENDING_REVIEW", label: "待审核" },
  { value: "PUBLISHED", label: "已发布" },
  { value: "OFFLINE", label: "已下架" },
  { value: "EXPIRED", label: "已过期" },
  { value: "REJECTED", label: "驳回" },
];

/**
 * P23 岗位管理（对应原型 #page-company-jobs，F3-03/F3-04）：
 * - 状态筛选（全部/草稿/待审核/已发布/已下架/已过期/驳回）+ 投递数；
 * - 操作按状态流转：草稿/驳回可编辑并提交审核；已发布可下架；已下架可重新提交审核；
 * - 驳回岗位展示驳回理由（Tooltip + 详情抽屉），修改后重新提交。
 */
export function CompanyJobsPage() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<StatusFilter>("ALL");
  const [keyword, setKeyword] = useState("");
  const [searchKeyword, setSearchKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize] = useState(10);
  const [data, setData] = useState<JobOwnList>({ total: 0, page: 1, pageSize: 10, items: [] });
  const [loading, setLoading] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [detail, setDetail] = useState<JobOwnDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const { message, modal } = App.useApp();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params: JobOwnListQuery = { page, pageSize };
      if (status !== "ALL") params.status = status;
      if (searchKeyword.trim()) params.keyword = searchKeyword.trim();
      const { data: res } = await api.get<JobOwnList>("/jobs/mine", { params });
      setData(res);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, status, searchKeyword]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (item: { id: string }) => {
    setDetailOpen(true);
    setDetailLoading(true);
    try {
      const { data: res } = await api.get<JobOwnDetail>(`/jobs/mine/${item.id}`);
      setDetail(res);
    } catch {
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const offline = (item: { id: string; title: string }) => {
    modal.confirm({
      title: "确认下架该岗位？",
      content: `下架后「${item.title}」将退出岗位库展示与匹配，历史投递保留；可重新提交审核后再次上架。`,
      okText: "确认下架",
      cancelText: "取消",
      onOk: async () => {
        setActing(item.id);
        try {
          const { data: res } = await api.post<{ message: string }>(`/jobs/${item.id}/offline`, {});
          void message.success(res.message);
          void load();
        } catch {
          // 拦截器统一提示
        } finally {
          setActing(null);
        }
      },
    });
  };

  const submitForReview = (item: { id: string; title: string; status: JobStatus }) => {
    modal.confirm({
      title: item.status === "OFFLINE" ? "确认重新提交审核？" : "确认提交审核？",
      content: `提交后「${item.title}」将进入就业办审核队列，审核通过后入库并参与匹配。`,
      okText: "确认提交",
      cancelText: "取消",
      onOk: async () => {
        setActing(item.id);
        try {
          const { data: res } = await api.post<{ message: string }>(`/jobs/${item.id}/submit`, {});
          void message.success(res.message);
          void load();
        } catch {
          // 拦截器统一提示
        } finally {
          setActing(null);
        }
      },
    });
  };

  const columns: ColumnsType<JobOwnItem> = [
    {
      title: "岗位名称",
      dataIndex: "title",
      ellipsis: true,
      render: (v: string, record) => (
        <Space size={4}>
          <a onClick={() => void openDetail(record)}>{v}</a>
          {record.status === "REJECTED" && record.rejectionReason && (
            <Tooltip title={record.rejectionReason}>
              <Tag color="red" style={{ marginInlineEnd: 0 }}>
                驳回
              </Tag>
            </Tooltip>
          )}
        </Space>
      ),
    },
    {
      title: "薪资",
      key: "salary",
      width: 110,
      render: (_, record) => formatSalary(record.salaryMin, record.salaryMax),
    },
    {
      title: "地点",
      dataIndex: "location",
      width: 110,
      ellipsis: true,
    },
    {
      title: "状态",
      dataIndex: "status",
      width: 90,
      render: (v: JobStatus) => {
        const meta = JOB_STATUS_META[v];
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    { title: "投递数", dataIndex: "applicationCount", width: 80 },
    {
      title: "发布时间",
      dataIndex: "publishedAt",
      width: 110,
      render: (v: string | null) => (v ? v.slice(0, 10) : "-"),
    },
    {
      title: "截止时间",
      dataIndex: "deadline",
      width: 110,
      render: (v: string | null) => (v ? v.slice(0, 10) : "-"),
    },
    {
      title: "操作",
      key: "actions",
      width: 220,
      render: (_, record) => {
        const editing = acting === record.id;
        return (
          <Space size={4} wrap>
            {(record.status === "DRAFT" || record.status === "REJECTED") && (
              <Button
                size="small"
                icon={<EditOutlined />}
                onClick={() => navigate(`/company/jobs/publish/${record.id}`)}
              >
                编辑
              </Button>
            )}
            {(record.status === "DRAFT" || record.status === "REJECTED") && (
              <Button
                size="small"
                type="primary"
                icon={<CloudUploadOutlined />}
                loading={editing}
                onClick={() => submitForReview(record)}
              >
                提交审核
              </Button>
            )}
            {record.status === "PUBLISHED" && (
              <>
                <Button size="small" icon={<EyeOutlined />} onClick={() => void openDetail(record)}>
                  详情
                </Button>
                <Button
                  size="small"
                  danger
                  icon={<StopOutlined />}
                  loading={editing}
                  onClick={() => offline(record)}
                >
                  下架
                </Button>
              </>
            )}
            {record.status === "OFFLINE" && (
              <Button
                size="small"
                icon={<CheckOutlined />}
                loading={editing}
                onClick={() => submitForReview(record)}
              >
                重新提交审核
              </Button>
            )}
            {(record.status === "PENDING_REVIEW" || record.status === "EXPIRED") && (
              <Button size="small" icon={<EyeOutlined />} onClick={() => void openDetail(record)}>
                详情
              </Button>
            )}
          </Space>
        );
      },
    },
  ];

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 16,
        }}
      >
        <div>
          <Title level={4} style={{ marginBottom: 4 }}>
            岗位管理
          </Title>
          <Text type="secondary">管理你发布的岗位：草稿、审核状态与上下架</Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>
            刷新
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => navigate("/company/jobs/publish")}
          >
            新增岗位
          </Button>
        </Space>
      </div>

      <Card bodyStyle={{ paddingTop: 8 }}>
        <div
          style={{
            marginBottom: 12,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <Segmented<StatusFilter>
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
            options={STATUS_FILTERS}
          />
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="按岗位名称搜索"
            value={keyword}
            onChange={(e) => {
              setKeyword(e.target.value);
              if (!e.target.value && searchKeyword) {
                // 清空输入即重置搜索（与「回车搜索」成对）
                setSearchKeyword("");
                setPage(1);
              }
            }}
            onPressEnter={() => {
              setSearchKeyword(keyword);
              setPage(1);
            }}
            style={{ width: 240 }}
          />
        </div>
        <Table<JobOwnItem>
          rowKey="id"
          columns={columns}
          dataSource={data.items}
          loading={loading}
          pagination={false}
          size="middle"
        />
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
          <Pagination
            current={page}
            pageSize={pageSize}
            total={data.total}
            showSizeChanger={false}
            showTotal={(t) => `共 ${t} 条`}
            onChange={(p) => setPage(p)}
          />
        </div>
      </Card>

      {/* 岗位详情抽屉（含驳回理由） */}
      <Drawer
        title={detail?.title ?? "岗位详情"}
        width={560}
        open={detailOpen}
        loading={detailLoading}
        onClose={() => setDetailOpen(false)}
      >
        {detail && (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {detail.status === "REJECTED" && detail.rejectionReason && (
              <Card size="small" style={{ borderColor: "#fca5a5", background: "#fef2f2" }}>
                <Text type="danger">驳回理由：{detail.rejectionReason}</Text>
                <Text type="secondary" style={{ display: "block", marginTop: 4 }}>
                  请修改后重新提交审核
                </Text>
              </Card>
            )}
            <Descriptions column={2} size="small" bordered>
              <Descriptions.Item label="当前状态" span={2}>
                <Tag color={JOB_STATUS_META[detail.status].color}>
                  {JOB_STATUS_META[detail.status].label}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="薪资">
                {formatSalary(detail.salaryMin, detail.salaryMax)}
              </Descriptions.Item>
              <Descriptions.Item label="工作性质">
                {EMPLOYMENT_TYPE_LABELS[detail.employmentType]}
              </Descriptions.Item>
              <Descriptions.Item label="工作地点" span={2}>
                {detail.location}
              </Descriptions.Item>
              <Descriptions.Item label="学历要求">
                {EDUCATION_LEVEL_LABELS[detail.educationRequirement]}
              </Descriptions.Item>
              <Descriptions.Item label="专业要求">{detail.majorRequirement ?? "不限"}</Descriptions.Item>
              <Descriptions.Item label="招聘人数">{detail.headcount ?? "-"}</Descriptions.Item>
              <Descriptions.Item label="截止时间">
                {detail.deadline ? detail.deadline.slice(0, 10) : "-"}
              </Descriptions.Item>
              <Descriptions.Item label="投递数" span={2}>
                {detail.applicationCount}
              </Descriptions.Item>
            </Descriptions>
            <div>
              <Text strong style={{ display: "block", marginBottom: 8 }}>
                技能标签
              </Text>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {detail.skillTags.length > 0 ? (
                  detail.skillTags.map((t) => <Tag key={t}>{t}</Tag>)
                ) : (
                  <Text type="secondary">未填写</Text>
                )}
              </div>
            </div>
            <div>
              <Text strong style={{ display: "block", marginBottom: 8 }}>
                职责要求
              </Text>
              <div style={{ whiteSpace: "pre-wrap", color: "#334155", lineHeight: 1.7 }}>
                {detail.description ?? "-"}
              </div>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
