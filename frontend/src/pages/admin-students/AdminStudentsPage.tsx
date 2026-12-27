import { useCallback, useEffect, useMemo, useState } from "react";
import {
  App,
  Button,
  Card,
  Input,
  Modal,
  Segmented,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { CheckOutlined, CloseOutlined, ProfileOutlined, ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { api } from "../../api/client";
import { fetchAttentionFlags } from "../../api/analytics";
import { StudentProfileDrawer } from "../admin-profiles/StudentProfileDrawer";

const { Text } = Typography;

/** 账号状态 → 展示文案与颜色（与后端 AccountStatus 一致） */
const STATUS_META: Record<string, { label: string; color: string }> = {
  PENDING_REVIEW: { label: "待审核", color: "gold" },
  ACTIVE: { label: "已通过", color: "green" },
  REJECTED: { label: "已驳回", color: "red" },
  DISABLED: { label: "已禁用", color: "default" },
};

const DEGREE_LABELS: Record<string, string> = {
  ASSOCIATE: "专科",
  BACHELOR: "本科",
  MASTER: "硕士",
  DOCTORATE: "博士",
};

interface ReviewItem {
  userId: string;
  studentId: string;
  studentNo: string;
  name: string;
  major: string;
  degree: string;
  enrollmentYear: number;
  graduationYear: number;
  email: string | null;
  status: string;
  rejectionReason: string | null;
  createdAt: string;
  reviewed: boolean;
}

interface ReviewPage {
  total: number;
  page: number;
  pageSize: number;
  items: ReviewItem[];
}

type TabKey = "PENDING_REVIEW" | "ACTIVE" | "REJECTED";

/** 状态过滤页签（对应原型 P41：待审核/已通过/已驳回） */
const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "PENDING_REVIEW", label: "待审核" },
  { key: "ACTIVE", label: "已通过" },
  { key: "REJECTED", label: "已驳回" },
];

/**
 * P41 学生审核（就业办后台，对应原型 #page-admin-students）：
 * 待审核/已通过/已驳回三页签 + 关键字搜索 + 分页表格；
 * 通过/驳回（驳回理由必填）调用就业办审核接口，写审计日志。
 * 路由（协调会话接线）：/admin/students（EMPLOYMENT_ADMIN 角色）。
 */
export function AdminStudentsPage() {
  const [tab, setTab] = useState<TabKey>("PENDING_REVIEW");
  const [keyword, setKeyword] = useState("");
  const [searchKeyword, setSearchKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [data, setData] = useState<ReviewPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<ReviewItem | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // F11-10：个体画像抽屉 + 重点关注标记
  const [profileStudentId, setProfileStudentId] = useState<string | null>(null);
  const [attentionFlags, setAttentionFlags] = useState<Record<string, boolean>>({});
  const { message, modal } = App.useApp();

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data: res } = await api.get<ReviewPage>("/students/review/list", {
        params: {
          status: tab,
          keyword: searchKeyword || undefined,
          // 分页参数显式 Number 化（后端 DTO 校验 @IsInt/@Min/@Max，query 恒为字符串）
          page: Number(page),
          pageSize: Number(pageSize),
        },
      });
      setData(res);
    } catch {
      // 错误由拦截器统一提示
    } finally {
      setLoading(false);
    }
  }, [tab, searchKeyword, page, pageSize]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  // F11-10：当前页学生重点关注标记（批量查询，失败静默）
  useEffect(() => {
    if (data?.items.length) {
      void fetchAttentionFlags(data.items.map((i) => i.studentId))
        .then(setAttentionFlags)
        .catch(() => undefined);
    } else {
      setAttentionFlags({});
    }
  }, [data]);

  const columns = useMemo<ColumnsType<ReviewItem>>(
    () => [
      { title: "学号", dataIndex: "studentNo", key: "studentNo", width: 140 },
      { title: "姓名", dataIndex: "name", key: "name", width: 110 },
      {
        title: "专业",
        dataIndex: "major",
        key: "major",
        width: 180,
        ellipsis: true,
      },
      {
        title: "学历 / 年份",
        key: "degreeYear",
        width: 150,
        render: (_, record) =>
          `${DEGREE_LABELS[record.degree] ?? record.degree} · ${record.enrollmentYear}级`,
      },
      {
        title: "校内邮箱",
        dataIndex: "email",
        key: "email",
        ellipsis: true,
      },
      {
        title: "提交时间",
        dataIndex: "createdAt",
        key: "createdAt",
        width: 120,
        render: (v: string) => v.slice(0, 10),
      },
      {
        title: "状态",
        dataIndex: "status",
        key: "status",
        width: 100,
        render: (status: string, record) => {
          const meta = STATUS_META[status] ?? { label: status, color: "default" };
          return status === "REJECTED" && record.rejectionReason ? (
            <Tooltip title={`驳回理由：${record.rejectionReason}`}>
              <Tag color={meta.color}>{meta.label}</Tag>
            </Tooltip>
          ) : (
            <Tag color={meta.color}>{meta.label}</Tag>
          );
        },
      },
      {
        title: "画像",
        key: "profile",
        width: 150,
        render: (_, record) => (
          <Space size={4}>
            <Button
              size="small"
              icon={<ProfileOutlined />}
              onClick={() => setProfileStudentId(record.studentId)}
            >
              画像
            </Button>
            {attentionFlags[record.studentId] && <Tag color="red">重点关注</Tag>}
          </Space>
        ),
      },
      {
        title: "操作",
        key: "actions",
        width: 170,
        render: (_, record) => {
          if (record.status !== "PENDING_REVIEW") {
            return (
              <Text type="secondary" style={{ fontSize: 12 }}>
                {record.status === "REJECTED"
                  ? "已驳回（可通知学生重新提交）"
                  : "已完成审核"}
              </Text>
              );
          }
          return (
            <Space>
              <Button
                type="primary"
                size="small"
                icon={<CheckOutlined />}
                onClick={() => void handleApprove(record)}
              >
                通过
              </Button>
              <Button
                size="small"
                danger
                icon={<CloseOutlined />}
                onClick={() => {
                  setRejectTarget(record);
                  setRejectReason("");
                }}
              >
                驳回
              </Button>
            </Space>
          );
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  /** 审核通过（二次确认） */
  const handleApprove = async (record: ReviewItem) => {
    modal.confirm({
      title: `确认通过 ${record.name}（${record.studentNo}）的认证申请？`,
      content: "通过后账号激活，学生即可登录并完善简历。",
      okText: "通过",
      cancelText: "取消",
      onOk: async () => {
        try {
          await api.post(`/students/review/${record.userId}/approve`);
          message.success(`已通过 ${record.name} 的认证审核`);
          void fetchData();
        } catch {
          // 错误由拦截器统一提示
        }
      },
    });
  };

  /** 审核驳回：理由必填 */
  const handleReject = async () => {
    if (!rejectTarget) return;
    const reason = rejectReason.trim();
    if (reason.length < 2) {
      message.warning("请填写驳回理由（至少 2 个字符）");
      return;
    }
    setSubmitting(true);
    try {
      await api.post(`/students/review/${rejectTarget.userId}/reject`, { reason });
      message.success(`已驳回 ${rejectTarget.name} 的认证申请`);
      setRejectTarget(null);
      void fetchData();
    } catch {
      // 错误由拦截器统一提示
    } finally {
      setSubmitting(false);
    }
  };

  const onPageChange = (p: number, ps: number) => {
    setPage(p);
    setPageSize(ps);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <Typography.Title level={4} style={{ margin: 0, color: "#0c4a6e" }}>
          学生审核
        </Typography.Title>
        <Text type="secondary">审核学生身份认证申请；通过后账号激活，驳回需填写理由</Text>
      </div>

      <Card>
        <Space direction="vertical" style={{ width: "100%" }} size={12}>
          <Space wrap style={{ justifyContent: "space-between", width: "100%" }}>
            <Segmented
              options={TABS.map((t) => ({ label: t.label, value: t.key }))}
              value={tab}
              onChange={(v) => {
                setTab(v as TabKey);
                setPage(1);
              }}
            />
            <Space>
              <Input
                allowClear
                prefix={<SearchOutlined />}
                placeholder="学号 / 姓名 / 邮箱"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onPressEnter={() => {
                  setSearchKeyword(keyword);
                  setPage(1);
                }}
                style={{ width: 240 }}
              />
              <Button
                icon={<SearchOutlined />}
                onClick={() => {
                  setSearchKeyword(keyword);
                  setPage(1);
                }}
              >
                搜索
              </Button>
              <Button icon={<ReloadOutlined />} onClick={() => void fetchData()}>
                刷新
              </Button>
            </Space>
          </Space>

          <Table<ReviewItem>
            rowKey="userId"
            columns={columns}
            dataSource={data?.items ?? []}
            loading={loading}
            pagination={{
              current: page,
              pageSize,
              total: data?.total ?? 0,
              showSizeChanger: true,
              showTotal: (t) => `共 ${t} 条`,
              onChange: onPageChange,
            }}
            scroll={{ x: 1230 }}
            locale={{ emptyText: tab === "PENDING_REVIEW" ? "暂无待审核的学生申请" : "暂无数据" }}
          />
        </Space>
      </Card>

      <Modal
        open={!!rejectTarget}
        title={`驳回 ${rejectTarget?.name ?? ""}（${rejectTarget?.studentNo ?? ""}）的认证申请`}
        okText="确认驳回"
        okButtonProps={{ danger: true, loading: submitting }}
        cancelText="取消"
        onOk={() => void handleReject()}
        onCancel={() => setRejectTarget(null)}
      >
        <Text type="secondary" style={{ display: "block", marginBottom: 8 }}>
          驳回理由将展示给学生，学生修改后可重新提交认证。
        </Text>
        <Input.TextArea
          rows={4}
          maxLength={500}
          showCount
          placeholder="如：学号与姓名不匹配，请核对后重新提交"
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
        />
      </Modal>

      {/* F11-10 学生个体画像抽屉 */}
      {profileStudentId && (
        <StudentProfileDrawer studentId={profileStudentId} onClose={() => setProfileStudentId(null)} />
      )}
    </div>
  );
}
