import { useCallback, useEffect, useState } from "react";
import {
  App,
  Button,
  Card,
  Descriptions,
  Drawer,
  Form,
  Input,
  Modal,
  Pagination,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import {
  AuditOutlined,
  CheckOutlined,
  CloseOutlined,
  EyeOutlined,
  ReloadOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import { api } from "../../api/client";
import type {
  JobAdminItem,
  JobAdminList,
  JobAdminListQuery,
} from "../../api/job";
import {
  EDUCATION_LEVEL_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  JOB_STATUS_META,
  SOURCE_TYPE_OPTIONS,
  formatSalary,
  sourceTagColor,
  type JobStatus,
  type JobSourceType,
} from "../../api/job";

const { Text, Title } = Typography;

type StatusFilter = "PENDING_REVIEW" | "PUBLISHED" | "REJECTED" | "ALL";

/**
 * P43 岗位审核（对应原型 #page-admin-jobs，F8-04）：
 * - 待审核列表（默认）+ 状态/来源/关键字筛选；
 * - 通过（岗位入库 PUBLISHED，进入岗位库参与匹配与展示）；
 * - 驳回（理由必填，落库展示给企业，企业修改后可重新提交）；
 * - 详情抽屉核对完整字段（含职责要求全文、来源与驳回理由）。
 */
export function AdminJobsPage() {
  const [status, setStatus] = useState<StatusFilter>("PENDING_REVIEW");
  const [sourceType, setSourceType] = useState<JobSourceType | undefined>();
  const [keyword, setKeyword] = useState<string>("");
  const [page, setPage] = useState(1);
  const [pageSize] = useState(10);
  const [data, setData] = useState<JobAdminList>({ total: 0, page: 1, pageSize: 10, items: [] });
  const [loading, setLoading] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [detail, setDetail] = useState<JobAdminItem | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<JobAdminItem | null>(null);
  const [rejectForm] = Form.useForm<{ reason: string }>();
  const { message, modal } = App.useApp();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params: JobAdminListQuery = { page, pageSize };
      if (status !== "ALL") params.status = status;
      if (sourceType) params.sourceType = sourceType;
      if (keyword.trim()) params.keyword = keyword.trim();
      const { data: res } = await api.get<JobAdminList>("/jobs/admin", { params });
      setData(res);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, status, sourceType, keyword]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (item: { id: string }) => {
    setDetailOpen(true);
    setDetailLoading(true);
    try {
      const { data: res } = await api.get<JobAdminItem>(`/jobs/admin/${item.id}`);
      setDetail(res);
    } catch {
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const approve = (item: JobAdminItem) => {
    modal.confirm({
      title: "确认通过审核？",
      content: `通过后「${item.title}」（${item.companyName}）将进入岗位库，参与匹配与展示。`,
      okText: "确认通过",
      cancelText: "取消",
      onOk: async () => {
        setActing(item.id);
        try {
          const { data: res } = await api.post<{ message: string }>(
            `/jobs/admin/${item.id}/review`,
            { result: "APPROVE" },
          );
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

  const submitReject = async () => {
    if (!rejectTarget) return;
    try {
      const { reason } = await rejectForm.validateFields();
      setActing(rejectTarget.id);
      const { data: res } = await api.post<{ message: string }>(
        `/jobs/admin/${rejectTarget.id}/review`,
        { result: "REJECT", reason },
      );
      void message.success(res.message);
      setRejectTarget(null);
      rejectForm.resetFields();
      void load();
    } catch {
      // 校验失败或请求失败：表单/拦截器已提示
    } finally {
      setActing(null);
    }
  };

  const openReject = (item: JobAdminItem) => {
    rejectForm.resetFields();
    setRejectTarget(item);
  };

  const columns: ColumnsType<JobAdminItem> = [
    {
      title: "岗位名称",
      dataIndex: "title",
      ellipsis: true,
      render: (v: string, record) => <a onClick={() => void openDetail(record)}>{v}</a>,
    },
    { title: "企业", dataIndex: "companyName", ellipsis: true, width: 160 },
    {
      title: "薪资",
      key: "salary",
      width: 100,
      render: (_, record) => formatSalary(record.salaryMin, record.salaryMax),
    },
    { title: "地点", dataIndex: "location", ellipsis: true, width: 110 },
    {
      title: "来源",
      key: "source",
      width: 150,
      render: (_, record) => (
        <Tag color={sourceTagColor(record.sourceType)} style={{ marginInlineEnd: 0 }}>
          {record.sourceType === "MANUAL" ? "手工发布" : `抓取 · ${record.sourceName ?? "互联网抓取"}`}
        </Tag>
      ),
    },
    {
      title: "截止时间",
      dataIndex: "deadline",
      width: 100,
      render: (v: string | null) => (v ? v.slice(0, 10) : "-"),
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
    {
      title: "操作",
      key: "actions",
      width: 200,
      render: (_, record) => {
        if (record.status !== "PENDING_REVIEW") {
          return (
            <Button size="small" icon={<EyeOutlined />} onClick={() => void openDetail(record)}>
              详情
            </Button>
          );
        }
        return (
          <Space size={4}>
            <Button
              size="small"
              type="primary"
              icon={<CheckOutlined />}
              loading={acting === record.id}
              onClick={() => approve(record)}
            >
              通过
            </Button>
            <Button size="small" danger icon={<CloseOutlined />} onClick={() => openReject(record)}>
              驳回
            </Button>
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
            岗位审核
          </Title>
          <Text type="secondary">审核企业发布的岗位信息：通过后入库并参与匹配，驳回需填写理由</Text>
        </div>
        <Space>
          <Segmented<StatusFilter>
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
            options={[
              { value: "PENDING_REVIEW", label: "待审核" },
              { value: "PUBLISHED", label: "已通过" },
              { value: "REJECTED", label: "已驳回" },
              { value: "ALL", label: "全部" },
            ]}
          />
          <Select
            allowClear
            placeholder="全部来源"
            style={{ width: 140 }}
            options={SOURCE_TYPE_OPTIONS}
            value={sourceType}
            onChange={(v) => {
              setSourceType(v);
              setPage(1);
            }}
          />
          <Input
            allowClear
            style={{ width: 200 }}
            prefix={<SearchOutlined style={{ color: "#94a3b8" }} />}
            placeholder="岗位名称 / 企业名称"
            value={keyword}
            onChange={(e) => {
              setKeyword(e.target.value);
              setPage(1);
            }}
            onPressEnter={() => void load()}
          />
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>
            刷新
          </Button>
        </Space>
      </div>

      <Card bodyStyle={{ paddingTop: 8 }}>
        <Table<JobAdminItem>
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

      {/* 岗位详情抽屉（审核核对） */}
      <Drawer
        title={detail?.title ?? "岗位详情"}
        width={560}
        open={detailOpen}
        loading={detailLoading}
        onClose={() => setDetailOpen(false)}
        extra={
          detail?.status === "PENDING_REVIEW" && (
            <Space>
              <Button
                size="small"
                type="primary"
                icon={<CheckOutlined />}
                onClick={() => {
                  setDetailOpen(false);
                  approve(detail);
                }}
              >
                通过
              </Button>
              <Button
                size="small"
                danger
                icon={<CloseOutlined />}
                onClick={() => {
                  setDetailOpen(false);
                  openReject(detail);
                }}
              >
                驳回
              </Button>
            </Space>
          )
        }
      >
        {detail && (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {detail.status === "REJECTED" && detail.rejectionReason && (
              <Card size="small" style={{ borderColor: "#fca5a5", background: "#fef2f2" }}>
                <Text type="danger">驳回理由：{detail.rejectionReason}</Text>
              </Card>
            )}
            <Descriptions column={2} size="small" bordered>
              <Descriptions.Item label="企业" span={2}>
                {detail.companyName}
                <Tag
                  color={sourceTagColor(detail.sourceType)}
                  style={{ marginInlineStart: 8 }}
                >
                  {detail.sourceType === "MANUAL" ? "手工发布" : `抓取 · ${detail.sourceName ?? "互联网抓取"}`}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="状态" span={2}>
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
                {detail.city ? `（${detail.city}）` : ""}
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
                {detail.description || "-"}
              </div>
            </div>
          </div>
        )}
      </Drawer>

      {/* 驳回理由弹窗（与原型 modal-reject 一致） */}
      <Modal
        title={
          <Space>
            <AuditOutlined />
            驳回岗位
          </Space>
        }
        open={!!rejectTarget}
        onOk={() => void submitReject()}
        onCancel={() => setRejectTarget(null)}
        okText="确认驳回"
        okButtonProps={{ danger: true, loading: !!acting }}
        cancelText="取消"
        destroyOnClose
      >
        <Text type="secondary" style={{ display: "block", marginBottom: 12 }}>
          驳回后企业将收到通知，可修改后重新提交审核；理由必填。
        </Text>
        <Form form={rejectForm} layout="vertical">
          <Form.Item
            label="驳回理由"
            name="reason"
            rules={[
              { required: true, message: "请填写驳回理由" },
              { max: 500, message: "理由不能超过 500 字" },
            ]}
          >
            <Input.TextArea rows={4} placeholder="如：薪资范围不规范 / 职责描述过于简单，请补充后重新提交" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
