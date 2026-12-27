import { useState } from "react";
import { Button, Card, Form, Input, Tabs, Typography, App } from "antd";
import { KeyOutlined, SafetyOutlined } from "@ant-design/icons";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuthStore } from "../stores/auth";
import { ROLE_HOME, ROLE_LABELS } from "../auth/roles";
import type { CurrentUser, Role } from "../auth/roles";

const { Text } = Typography;

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: CurrentUser;
}

/**
 * P01 账号登录（对应原型 index.html #page-login）：
 * 四类角色页签切换，统一账号密码入口，后端按账号角色返回。
 * 登录成功后按角色跳转对应工作台（学生/企业/就业办/系统管理员）。
 */
export function LoginPage() {
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<Role>("STUDENT");
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const login = useAuthStore((s) => s.login);
  const { message } = App.useApp();

  // 账号占位提示（与原型演示数据一致；正式环境不提示默认密码）
  const placeholderByTab: Record<Role, { account: string; label: string }> = {
    STUDENT: { account: "如 2023123456", label: "学号" },
    ENTERPRISE: { account: "企业注册账号", label: "企业账号" },
    EMPLOYMENT_ADMIN: { account: "就业办工号", label: "工号" },
    SYSTEM_ADMIN: { account: "系统管理员工号", label: "工号" },
  };

  const finish = async (values: { username: string; password: string }) => {
    setLoading(true);
    try {
      const { data } = await api.post<LoginResponse>("/auth/login", values);
      login({ accessToken: data.accessToken, refreshToken: data.refreshToken }, data.user);
      message.success(`登录成功，欢迎${data.user.name ? `，${data.user.name}` : ""}！`);

      // token 过期被踢回登录页时，回跳原页面；否则进角色工作台
      const expired = searchParams.get("expired");
      const from = searchParams.get("from");
      if (expired === "1" && from) {
        navigate(from, { replace: true });
      } else {
        navigate(ROLE_HOME[data.user.role], { replace: true });
      }
    } catch {
      // 错误提示由 axios 拦截器统一弹出（401 用户名或密码错误 / 账号待审核等）
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        minHeight: "calc(100vh - 24px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "linear-gradient(135deg, #e0f2fe 0%, #f8fafc 100%)",
        borderRadius: 12,
      }}
    >
      <Card style={{ width: 420, border: "1px solid #0369a1" }}>
        <div style={{ textAlign: "center", marginBottom: 16 }}>
          <SafetyOutlined style={{ fontSize: 32, color: "#0369a1" }} />
          <h2 style={{ margin: "8px 0 4px", color: "#0c4a6e" }}>账号登录</h2>
          <Text type="secondary">学生就业平台 · 统一身份认证</Text>
        </div>

        <Tabs
          activeKey={activeTab}
          onChange={(key) => setActiveTab(key as Role)}
          centered
          items={(Object.keys(ROLE_LABELS) as Role[]).map((role) => ({
            key: role,
            label: ROLE_LABELS[role],
          }))}
        />

        <Form layout="vertical" onFinish={finish} autoComplete="off">
          <Form.Item
            label={placeholderByTab[activeTab].label}
            name="username"
            rules={[{ required: true, message: `请输入${placeholderByTab[activeTab].label}` }]}
          >
            <Input placeholder={placeholderByTab[activeTab].account} />
          </Form.Item>
          <Form.Item
            label="密码"
            name="password"
            rules={[{ required: true, message: "请输入密码" }]}
          >
            <Input.Password placeholder="请输入密码" prefix={<KeyOutlined />} />
          </Form.Item>
          <Form.Item style={{ marginBottom: 8 }}>
            <Button type="primary" htmlType="submit" block loading={loading}>
              登 录
            </Button>
          </Form.Item>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: 13,
              color: "#64748b",
            }}
          >
            <a onClick={() => navigate("/forgot-password")}>忘记密码？</a>
            <span>
              还没有账号？
              <a onClick={() => message.info("学生注册上线于 T04")}>学生注册</a>
              {" / "}
              <a onClick={() => navigate("/register/company")}>企业注册</a>
            </span>
          </div>
        </Form>
      </Card>
    </div>
  );
}

