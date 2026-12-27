import { useState } from "react";
import { Alert, App, Button, Card, Form, Input, Typography } from "antd";
import { KeyOutlined, MailOutlined, SafetyOutlined } from "@ant-design/icons";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../../api/client";
import { useAuthStore } from "../../stores/auth";

const { Text } = Typography;

/**
 * P01 忘记密码 / 密码重置（F1-07）：
 * - 无 token 时请求校内邮箱重置链接；
 * - 邮件链接携带 token 时直接进入重置表单；
 * - 重置成功后清空登录态并跳转登录页，强制重新登录。
 */
export function ForgotPasswordPage() {
  const [requestLoading, setRequestLoading] = useState(false);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const token = searchParams.get("token");

  const requestReset = async (values: { email: string }) => {
    setRequestLoading(true);
    try {
      await api.post("/auth/password-reset/request", values);
      setSent(true);
      message.success("若邮箱对应已激活账号，重置链接已发送，请查收校内邮箱");
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setRequestLoading(false);
    }
  };

  const confirmPasswordReset = async (values: { password: string }) => {
    if (!token) return;
    setConfirmLoading(true);
    try {
      await api.post("/auth/password-reset/confirm", { token, password: values.password });
      useAuthStore.getState().clear();
      message.success("密码已重置，请使用新密码重新登录");
      navigate("/login", { replace: true });
    } catch {
      // 链接过期 / 密码校验错误由 axios 拦截器统一弹出
    } finally {
      setConfirmLoading(false);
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
      <Card style={{ width: 440, border: "1px solid #0369a1" }}>
        <div style={{ textAlign: "center", marginBottom: 16 }}>
          <SafetyOutlined style={{ fontSize: 32, color: "#0369a1" }} />
          <h2 style={{ margin: "8px 0 4px", color: "#0c4a6e" }}>
            {token ? "设置新密码" : "忘记密码"}
          </h2>
          <Text type="secondary">
            {token ? "重置成功后需使用新密码重新登录" : "使用账号绑定的校内邮箱接收重置链接"}
          </Text>
        </div>

        {token ? (
          <Form layout="vertical" onFinish={confirmPasswordReset} autoComplete="off">
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
              message="重置链接 30 分钟内有效，且只能使用一次。"
            />
            <Form.Item
              label="新密码"
              name="password"
              rules={[
                { required: true, message: "请输入新密码" },
                {
                  pattern: /^(?=.*[A-Za-z])(?=.*\d).{8,128}$/,
                  message: "密码至少 8 位，且须同时包含字母和数字",
                },
              ]}
            >
              <Input.Password placeholder="请输入新密码" prefix={<KeyOutlined />} />
            </Form.Item>
            <Form.Item
              label="确认新密码"
              name="confirmPassword"
              dependencies={["password"]}
              rules={[
                { required: true, message: "请再次输入新密码" },
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    if (!value || getFieldValue("password") === value) {
                      return Promise.resolve();
                    }
                    return Promise.reject(new Error("两次输入的密码不一致"));
                  },
                }),
              ]}
            >
              <Input.Password placeholder="请再次输入新密码" prefix={<KeyOutlined />} />
            </Form.Item>
            <Button type="primary" htmlType="submit" block loading={confirmLoading}>
              重置密码
            </Button>
          </Form>
        ) : (
          <Form layout="vertical" onFinish={requestReset} autoComplete="off">
            <Form.Item
              label="校内邮箱"
              name="email"
              rules={[
                { required: true, message: "请输入校内邮箱" },
                { type: "email", message: "邮箱格式不正确" },
              ]}
            >
              <Input placeholder="如 zhangming@university.edu.cn" prefix={<MailOutlined />} />
            </Form.Item>
            <Button type="primary" htmlType="submit" block loading={requestLoading}>
              发送重置链接
            </Button>
            {sent && (
              <Alert
                style={{ marginTop: 16 }}
                type="success"
                showIcon
                message="邮件已提交发送。若未收到，请检查垃圾箱或稍后重试。"
              />
            )}
          </Form>
        )}

        <div style={{ marginTop: 16, textAlign: "center", fontSize: 13 }}>
          <a onClick={() => navigate("/login")}>返回登录</a>
        </div>
      </Card>
    </div>
  );
}
