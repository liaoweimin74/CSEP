import { useCallback, useEffect, useState } from "react";
import {
  App,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Pagination,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import {
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  StopOutlined,
  UserSwitchOutlined,
} from "@ant-design/icons";
import { api } from "../../api/client";
import {
  ACCOUNT_STATUS_META,
  MANAGEABLE_ROLES,
  type AccountItem,
  type AccountList,
  type AccountStatus,
  type Role,
} from "../../api/system";
import { ROLE_LABELS } from "../../auth/roles";

const { Text, Title } = Typography;

type StatusFilter = AccountStatus | "ALL";
type RoleFilter = Role | "ALL";

/**
 * F10-01 / P50 账号权限管理（对应原型 #sys-accounts，系统管理员专属）：
 * - 账号表格：账号、姓名、角色、状态、操作（改角色/禁用/启用）；
 * - 新增账号按钮（仅管理角色，学生/企业账号由注册流程产生）；
 * - 角色修改 / 禁用启用后刷新列表，保证角色变更生效。
 */
export function SysAccountsPage() {
  const [role, setRole] = useState<RoleFilter>("ALL");
  const [status, setStatus] = useState<StatusFilter>("ALL");
  const [keyword, setKeyword] = useState("");
  const [searchKeyword, setSearchKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize] = useState(10);
  const [data, setData] = useState<AccountList>({ total: 0, page: 1, pageSize: 10, items: [] });
  const [loading, setLoading] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm] = Form.useForm<{
    username: string;
    name: string;
    role: Role;
    password: string;
    email?: string;
    phone?: string;
  }>();
  const [roleTarget, setRoleTarget] = useState<AccountItem | null>(null);
  const [roleForm] = Form.useForm<{ role: Role; reason?: string }>();
  const { message, modal } = App.useApp();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string | number> = { page, pageSize };
      if (role !== "ALL") params.role = role;
      if (status !== "ALL") params.status = status;
      if (searchKeyword) params.keyword = searchKeyword;
      const { data: res } = await api.get<AccountList>("/system/accounts", { params });
      setData(res);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, role, status, searchKeyword]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitCreate = async () => {
    try {
      const values = await createForm.validateFields();
      setActing("create");
      await api.post("/system/accounts", values);
      void message.success(`账号「${values.username}」已创建并启用`);
      setCreateOpen(false);
      createForm.resetFields();
      setPage(1);
      void load();
    } catch {
      // 校验失败或请求失败：表单/拦截器已提示
    } finally {
      setActing(null);
    }
  };

  const toggleStatus = (item: AccountItem) => {
    const disabling = item.status === "ACTIVE";
    modal.confirm({
      title: disabling ? "确认禁用该账号？" : "确认启用该账号？",
      content: disabling
        ? `禁用后「${item.username}」将无法登录，已登录会话立即失效。`
        : `启用后「${item.username}」可重新登录平台。`,
      okText: disabling ? "确认禁用" : "确认启用",
      okButtonProps: disabling ? { danger: true } : undefined,
      cancelText: "取消",
      onOk: async () => {
        setActing(item.id);
        try {
          await api.post(`/system/accounts/${item.id}/status`, {
            status: disabling ? "DISABLED" : "ACTIVE",
          });
          void message.success(disabling ? "账号已禁用" : "账号已启用");
          void load();
        } catch {
          // 拦截器统一提示
        } finally {
          setActing(null);
        }
      },
    });
  };

  const submitRole = async () => {
    if (!roleTarget) return;
    try {
      const values = await roleForm.validateFields();
      setActing(roleTarget.id);
      await api.post(`/system/accounts/${roleTarget.id}/role`, values);
      void message.success(`「${roleTarget.username}」角色已变更为${ROLE_LABELS[values.role]}`);
      setRoleTarget(null);
      roleForm.resetFields();
      void load();
    } catch {
      // 校验失败或请求失败：表单/拦截器已提示
    } finally {
      setActing(null);
    }
  };

  const columns: ColumnsType<AccountItem> = [
    { title: "账号", dataIndex: "username", width: 140, ellipsis: true },
    { title: "姓名", dataIndex: "name", width: 120, ellipsis: true },
    {
      title: "角色",
      dataIndex: "role",
      width: 120,
      render: (v: Role) => ROLE_LABELS[v] ?? v,
    },
    {
      title: "状态",
      dataIndex: "status",
      width: 90,
      render: (v: AccountStatus) => {
        const meta = ACCOUNT_STATUS_META[v];
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    { title: "邮箱", dataIndex: "email", ellipsis: true },
    {
      title: "关联档案",
      dataIndex: "profileBrief",
      width: 140,
      ellipsis: true,
      render: (v: string | null) => v ?? "-",
    },
    {
      title: "最近登录",
      dataIndex: "lastLoginAt",
      width: 110,
      render: (v: string | null) => (v ? v.slice(0, 10) : "-"),
    },
    { title: "创建时间", dataIndex: "createdAt", width: 110, render: (v: string) => v.slice(0, 10) },
    {
      title: "操作",
      key: "actions",
      width: 200,
      render: (_: unknown, record) => (
        <Space>
          {MANAGEABLE_ROLES.includes(record.role) ? (
            <Button
              size="small"
              icon={<UserSwitchOutlined />}
              onClick={() => {
                roleForm.resetFields();
                setRoleTarget(record);
              }}
            >
              改角色
            </Button>
          ) : (
            <Button size="small" icon={<UserSwitchOutlined />} disabled title="学生/企业账号角色由注册流程与审核管理">
              改角色
            </Button>
          )}
          {record.status === "ACTIVE" || record.status === "DISABLED" ? (
            <Button
              size="small"
              danger={record.status === "ACTIVE"}
              icon={record.status === "ACTIVE" ? <StopOutlined /> : undefined}
              loading={acting === record.id}
              onClick={() => toggleStatus(record)}
            >
              {record.status === "ACTIVE" ? "禁用" : "启用"}
            </Button>
          ) : (
            <Button size="small" disabled title="待审核/已驳回账号请在审核流程中处理">
              {ACCOUNT_STATUS_META[record.status].label}
            </Button>
          )}
        </Space>
      ),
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
            账号权限管理
          </Title>
          <Text type="secondary">账号列表 / 新建管理账号 / 禁用启用 / 角色修改（角色变更即时生效）</Text>
        </div>
        <Space wrap>
          <Select<RoleFilter>
            value={role}
            onChange={(v) => {
              setRole(v);
              setPage(1);
            }}
            style={{ width: 150 }}
            options={[
              { value: "ALL", label: "全部角色" },
              { value: "SYSTEM_ADMIN", label: ROLE_LABELS.SYSTEM_ADMIN },
              { value: "EMPLOYMENT_ADMIN", label: ROLE_LABELS.EMPLOYMENT_ADMIN },
              { value: "ENTERPRISE", label: ROLE_LABELS.ENTERPRISE },
              { value: "STUDENT", label: ROLE_LABELS.STUDENT },
            ]}
          />
          <Select<StatusFilter>
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
            style={{ width: 130 }}
            options={[
              { value: "ALL", label: "全部状态" },
              { value: "ACTIVE", label: "正常" },
              { value: "DISABLED", label: "已禁用" },
              { value: "PENDING_REVIEW", label: "待审核" },
              { value: "REJECTED", label: "已驳回" },
            ]}
          />
          <Input
            allowClear
            style={{ width: 200 }}
            prefix={<SearchOutlined />}
            placeholder="账号 / 姓名 / 邮箱"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onPressEnter={() => {
              setSearchKeyword(keyword.trim());
              setPage(1);
            }}
          />
          <Button
            icon={<SearchOutlined />}
            onClick={() => {
              setSearchKeyword(keyword.trim());
              setPage(1);
            }}
          >
            搜索
          </Button>
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>
            刷新
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              createForm.resetFields();
              setCreateOpen(true);
            }}
          >
            新增账号
          </Button>
        </Space>
      </div>

      <Card bodyStyle={{ paddingTop: 8 }}>
        <Table<AccountItem>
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

      {/* 新增账号（原型 P50「新增账号按钮」；仅管理角色） */}
      <Modal
        title={
          <Space>
            <PlusOutlined />
            新增账号
          </Space>
        }
        open={createOpen}
        onOk={() => void submitCreate()}
        onCancel={() => setCreateOpen(false)}
        okText="创建"
        okButtonProps={{ loading: acting === "create" }}
        cancelText="取消"
        destroyOnClose
      >
        <Text type="secondary" style={{ display: "block", marginBottom: 12 }}>
          仅支持创建管理角色账号（就业办管理员/系统管理员）；学生与企业账号请走注册流程。
        </Text>
        <Form form={createForm} layout="vertical">
          <Form.Item
            label="登录账号"
            name="username"
            rules={[
              { required: true, message: "请输入登录账号" },
              {
                pattern: /^[A-Za-z][A-Za-z0-9]{5,31}$/,
                message: "字母开头的 6-32 位字母或数字",
              },
            ]}
          >
            <Input placeholder="如 sysadmin02" />
          </Form.Item>
          <Form.Item
            label="姓名"
            name="name"
            rules={[
              { required: true, message: "请输入姓名" },
              { max: 64, message: "姓名不能超过 64 字" },
            ]}
          >
            <Input placeholder="真实姓名" />
          </Form.Item>
          <Form.Item
            label="角色"
            name="role"
            rules={[{ required: true, message: "请选择角色" }]}
          >
            <Select
              options={[
                { value: "EMPLOYMENT_ADMIN", label: ROLE_LABELS.EMPLOYMENT_ADMIN },
                { value: "SYSTEM_ADMIN", label: ROLE_LABELS.SYSTEM_ADMIN },
              ]}
            />
          </Form.Item>
          <Form.Item
            label="初始密码"
            name="password"
            rules={[
              { required: true, message: "请输入初始密码" },
              {
                pattern: /^(?=.*[A-Za-z])(?=.*\d).{8,128}$/,
                message: "至少 8 位且同时包含字母和数字",
              },
            ]}
          >
            <Input.Password placeholder="至少 8 位，含字母和数字" autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            label="邮箱（可选）"
            name="email"
            rules={[{ type: "email", message: "邮箱格式不正确" }]}
          >
            <Input placeholder="用于找回密码与通知" />
          </Form.Item>
          <Form.Item label="联系电话（可选）" name="phone">
            <Input placeholder="联系电话" />
          </Form.Item>
        </Form>
      </Modal>

      {/* 角色修改弹窗（F10-01 验收：角色变更生效） */}
      <Modal
        title={
          <Space>
            <UserSwitchOutlined />
            修改角色
          </Space>
        }
        open={!!roleTarget}
        onOk={() => void submitRole()}
        onCancel={() => setRoleTarget(null)}
        okText="确认修改"
        okButtonProps={{ loading: acting === roleTarget?.id }}
        cancelText="取消"
        destroyOnClose
      >
        <Text type="secondary" style={{ display: "block", marginBottom: 12 }}>
          将「{roleTarget?.username}」（{roleTarget?.name}）的角色由
          {roleTarget ? ROLE_LABELS[roleTarget.role] : ""}调整为：
        </Text>
        <Form form={roleForm} layout="vertical" initialValues={{ role: roleTarget?.role }}>
          <Form.Item label="目标角色" name="role" rules={[{ required: true, message: "请选择目标角色" }]}>
            <Select
              options={[
                { value: "EMPLOYMENT_ADMIN", label: ROLE_LABELS.EMPLOYMENT_ADMIN },
                { value: "SYSTEM_ADMIN", label: ROLE_LABELS.SYSTEM_ADMIN },
              ]}
            />
          </Form.Item>
          <Form.Item label="操作原因（可选，写入审计日志）" name="reason">
            <Input.TextArea rows={2} maxLength={500} placeholder="如：岗位轮换，交接就业办管理职责" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
