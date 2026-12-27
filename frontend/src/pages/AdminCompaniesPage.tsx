import { useCallback, useEffect, useState } from "react";
import {
  App,
  Button,
  Card,
  Descriptions,
  Drawer,
  Form,
  Image,
  Input,
  Modal,
  Pagination,
  Segmented,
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
  FileImageOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import { api } from "../api/client";
import type {
  AdminEnterpriseDetail,
  AdminEnterpriseItem,
  AdminEnterpriseList,
  EnterpriseReviewResult,
} from "../api/enterprise";
import { ENTERPRISE_SCALE_LABELS, ENTERPRISE_STATUS_META } from "../api/enterprise";
import { EnterpriseProfileDrawer } from "./admin-profiles/EnterpriseProfileDrawer";

const { Text, Title } = Typography;

type StatusFilter = "PENDING_REVIEW" | "ACTIVE" | "REJECTED" | "ALL";

/**
 * P42 企业审核（对应原型 #admin-companies）：
 * - 待审核列表（默认）+ 状态筛选；
 * - 通过（激活账号）/ 驳回（理由必填，弹窗填写）；
 * - 查看详情抽屉：企业信息 + 营业执照预览（MinIO 预签名 URL，10 分钟有效）。
 */
export function AdminCompaniesPage() {
  const [status, setStatus] = useState<StatusFilter>("PENDING_REVIEW");
  const [page, setPage] = useState(1);
  const [pageSize] = useState(10);
  const [data, setData] = useState<AdminEnterpriseList>({ total: 0, page: 1, pageSize: 10, items: [] });
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<AdminEnterpriseDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<AdminEnterpriseItem | null>(null);
  const [rejectForm] = Form.useForm<{ reason: string }>();
  const [acting, setActing] = useState<string | null>(null);
  const { message, modal } = App.useApp();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string | number> = { page, pageSize };
      if (status !== "ALL") params.status = status;
      const { data: res } = await api.get<AdminEnterpriseList>("/enterprise/admin", { params });
      setData(res);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (item: AdminEnterpriseItem) => {
    setDetailOpen(true);
    setDetailLoading(true);
    try {
      const { data: res } = await api.get<AdminEnterpriseDetail>(`/enterprise/admin/${item.id}`);
      setDetail(res);
    } catch {
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const approve = (item: AdminEnterpriseItem) => {
    modal.confirm({
      title: "确认通过审核？",
      content: `通过后「${item.name}」的企业账号将激活，可登录发布岗位。`,
      okText: "确认通过",
      cancelText: "取消",
      onOk: async () => {
        setActing(item.id);
        try {
          const { data: res } = await api.post<EnterpriseReviewResult>(
            `/enterprise/admin/${item.id}/review`,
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
      const { data: res } = await api.post<EnterpriseReviewResult>(
        `/enterprise/admin/${rejectTarget.id}/review`,
        { result: "REJECT", reason },
      );
      void message.success("已驳回，理由将展示给企业");
      setRejectTarget(null);
      rejectForm.resetFields();
      void load();
      void res;
    } catch {
      // 校验失败或请求失败：表单/拦截器已提示
    } finally {
      setActing(null);
    }
  };

  const openReject = (item: AdminEnterpriseItem) => {
    rejectForm.resetFields();
    setRejectTarget(item);
  };

  // F11-11 企业合作档案抽屉
  const [profileTarget, setProfileTarget] = useState<AdminEnterpriseItem | null>(null);

  const columns: ColumnsType<AdminEnterpriseItem> = [
    { title: "企业名称", dataIndex: "name", ellipsis: true },
    { title: "统一社会信用代码", dataIndex: "unifiedSocialCreditCode", width: 190, ellipsis: true },
    { title: "行业", dataIndex: "industry", width: 130, ellipsis: true },
    { title: "联系人", dataIndex: "contactName", width: 100 },
    {
      title: "营业执照",
      dataIndex: "license",
      width: 100,
      render: (_: unknown, record) => (
        <Button
          size="small"
          icon={<FileImageOutlined />}
          onClick={() => void openDetail(record)}
        >
          查看
        </Button>
      ),
    },
    {
      title: "提交时间",
      dataIndex: "createdAt",
      width: 110,
      render: (v: string) => v.slice(0, 10),
    },
    {
      title: "状态",
      dataIndex: "status",
      width: 90,
      render: (v: AdminEnterpriseItem["status"]) => {
        const meta = ENTERPRISE_STATUS_META[v];
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: "合作档案",
      key: "profile",
      width: 100,
      render: (_: unknown, record) => (
        <Button size="small" icon={<EyeOutlined />} onClick={() => setProfileTarget(record)}>
          画像
        </Button>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 190,
      render: (_: unknown, record) => {
        if (record.status !== "PENDING_REVIEW") {
          return (
            <Button size="small" icon={<EyeOutlined />} onClick={() => void openDetail(record)}>
              详情
            </Button>
          );
        }
        return (
          <Space>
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
            企业审核
          </Title>
          <Text type="secondary">审核企业入驻申请：营业执照核验、通过/驳回（驳回需填写理由）</Text>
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
              { value: "ACTIVE", label: "已通过" },
              { value: "REJECTED", label: "已驳回" },
              { value: "ALL", label: "全部" },
            ]}
          />
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>
            刷新
          </Button>
        </Space>
      </div>

      <Card bodyStyle={{ paddingTop: 8 }}>
        <Table<AdminEnterpriseItem>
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

      {/* 企业详情抽屉（含营业执照预览） */}
      <Drawer
        title={detail?.name ?? "企业详情"}
        width={560}
        open={detailOpen}
        loading={detailLoading}
        onClose={() => setDetailOpen(false)}
      >
        {detail && (
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="企业名称">{detail.name}</Descriptions.Item>
              <Descriptions.Item label="统一社会信用代码">
                {detail.unifiedSocialCreditCode}
              </Descriptions.Item>
              <Descriptions.Item label="行业">{detail.industry ?? "-"}</Descriptions.Item>
              <Descriptions.Item label="规模">
                {detail.scale
                  ? (ENTERPRISE_SCALE_LABELS[detail.scale as keyof typeof ENTERPRISE_SCALE_LABELS] ??
                    detail.scale)
                  : "-"}
              </Descriptions.Item>
              <Descriptions.Item label="联系人">
                {detail.contactName}（{detail.contactPhone ?? "-"}）
              </Descriptions.Item>
              <Descriptions.Item label="企业账号">
                {detail.account.username}{" "}
                <Tag color={ENTERPRISE_STATUS_META[detail.status].color}>
                  {ENTERPRISE_STATUS_META[detail.status].label}
                </Tag>
              </Descriptions.Item>
              {detail.rejectionReason && (
                <Descriptions.Item label="驳回理由">
                  <Text type="danger">{detail.rejectionReason}</Text>
                </Descriptions.Item>
              )}
            </Descriptions>

            <div>
              <Text strong style={{ display: "block", marginBottom: 8 }}>
                营业执照扫描件
              </Text>
              {detail.license.mimeType === "application/pdf" ? (
                <Button type="link" href={detail.license.url} target="_blank">
                  打开 PDF 查看（链接 10 分钟内有效）
                </Button>
              ) : (
                <Image
                  src={detail.license.url}
                  alt={detail.license.fileName ?? "营业执照"}
                  width={360}
                  style={{ border: "1px solid #e2e8f0", borderRadius: 8 }}
                />
              )}
            </div>
          </div>
        )}
      </Drawer>

      {/* 驳回理由弹窗（原型 modal-reject） */}
      <Modal
        title={
          <Space>
            <AuditOutlined />
            驳回申请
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
          驳回后将通知「{rejectTarget?.name}」，企业可修改资料后重新提交；理由必填。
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
            <Input.TextArea rows={4} placeholder="如：营业执照与企业名称不一致，请重新上传" />
          </Form.Item>
        </Form>
      </Modal>

      {/* F11-11 企业合作档案抽屉 */}
      {profileTarget && (
        <EnterpriseProfileDrawer
          enterpriseId={profileTarget.id}
          enterpriseName={profileTarget.name}
          onClose={() => setProfileTarget(null)}
        />
      )}
    </div>
  );
}
