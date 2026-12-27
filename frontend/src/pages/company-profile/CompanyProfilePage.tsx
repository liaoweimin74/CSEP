import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Form,
  Input,
  Row,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from "antd";
import { FileImageOutlined, SaveOutlined } from "@ant-design/icons";
import { api } from "../../api/client";
import type { EnterpriseProfilePayload, EnterpriseScale, OwnEnterprise } from "../../api/enterprise";
import { ENTERPRISE_SCALE_LABELS, ENTERPRISE_STATUS_META, INDUSTRY_OPTIONS } from "../../api/enterprise";
import { useAuthStorePersisted } from "../../auth/useAuthStorePersisted";

const { Text, Title } = Typography;

interface ProfileFormValues {
  industry?: string;
  scale?: EnterpriseScale;
  contactName: string;
  contactPhone: string;
  email?: string;
  description?: string;
}

/**
 * P21 企业资料（对应原型 #page-company-profile，功能点 F3-01）：
 * - 企业名称与统一社会信用代码与营业执照一致，只读展示不可修改；
 * - 可编辑：行业、规模、联系人、联系电话、邮箱、企业简介（联系人/电话必填校验）；
 * - 营业执照只读预览（MinIO 预签名 URL，10 分钟有效，点击新窗口查看）；
 * - 保存走 PATCH /enterprise/me，成功后用返回的最新资料回填。
 * 路由（协调会话接线）：/company/profile（ENTERPRISE 角色）。
 */
export function CompanyProfilePage() {
  const [form] = Form.useForm<ProfileFormValues>();
  const [profile, setProfile] = useState<OwnEnterprise | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const hydrated = useAuthStorePersisted();
  const { message } = App.useApp();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<OwnEnterprise>("/enterprise/me");
      setProfile(data);
      form.setFieldsValue({
        industry: data.industry ?? undefined,
        scale: (data.scale as EnterpriseScale) ?? undefined,
        contactName: data.contactName,
        contactPhone: data.contactPhone ?? undefined,
        email: data.account.email ?? undefined,
        description: data.description ?? undefined,
      });
    } catch {
      // 错误由拦截器统一提示
    } finally {
      setLoading(false);
    }
  }, [form]);

  useEffect(() => {
    if (!hydrated) return;
    void load();
  }, [hydrated, load]);

  const save = async (values: ProfileFormValues) => {
    setSaving(true);
    try {
      const payload: EnterpriseProfilePayload = {
        industry: values.industry,
        scale: values.scale,
        contactName: values.contactName.trim(),
        contactPhone: values.contactPhone.trim(),
        email: values.email?.trim() || undefined,
        description: values.description,
      };
      const { data } = await api.patch<OwnEnterprise>("/enterprise/me", payload);
      setProfile(data);
      form.setFieldsValue({
        industry: data.industry ?? undefined,
        scale: (data.scale as EnterpriseScale) ?? undefined,
        contactName: data.contactName,
        contactPhone: data.contactPhone ?? undefined,
        email: data.account.email ?? undefined,
        description: data.description ?? undefined,
      });
      void message.success("企业资料已保存");
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setSaving(false);
    }
  };

  if (!hydrated || (loading && !profile)) {
    return (
      <div style={{ display: "flex", justifyContent: "center", paddingTop: 120 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (!profile) {
    return (
      <Card>
        <Text type="secondary">企业资料加载失败，请刷新重试</Text>
      </Card>
    );
  }

  const statusMeta = ENTERPRISE_STATUS_META[profile.status];

  return (
    <div style={{ maxWidth: 860, margin: "0 auto" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          flexWrap: "wrap",
          gap: 12,
          marginBottom: 16,
        }}
      >
        <div>
          <Title level={4} style={{ margin: 0, color: "#0c4a6e" }}>
            企业资料
          </Title>
          <Text type="secondary">维护企业公开信息，企业名称与信用代码以营业执照为准不可修改</Text>
        </div>
        <Space size={8}>
          <Tag color={statusMeta.color}>{statusMeta.label}</Tag>
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={saving}
            onClick={() => form.submit()}
          >
            保存
          </Button>
        </Space>
      </div>

      {profile.status === "REJECTED" && profile.rejectionReason && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message="认证未通过"
          description={`${profile.rejectionReason}（可修改资料后联系就业办重新提交认证）`}
        />
      )}

      <Card>
        <Form<ProfileFormValues>
          form={form}
          layout="vertical"
          requiredMark
          onFinish={save}
          disabled={saving}
        >
          <Row gutter={[24, 4]}>
            <Col xs={24} md={12}>
              <Form.Item label="企业名称（不可修改）">
                <Input value={profile.name} disabled />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item label="统一社会信用代码（不可修改）">
                <Input value={profile.unifiedSocialCreditCode} disabled />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="industry" label="行业">
                <Select
                  options={INDUSTRY_OPTIONS}
                  allowClear
                  placeholder="请选择所属行业"
                  showSearch
                  optionFilterProp="label"
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="scale" label="企业规模">
                <Select
                  options={Object.entries(ENTERPRISE_SCALE_LABELS).map(([value, label]) => ({
                    value: value as EnterpriseScale,
                    label,
                  }))}
                  allowClear
                  placeholder="请选择企业规模"
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                name="contactName"
                label="联系人"
                rules={[{ required: true, message: "请输入联系人" }]}
              >
                <Input placeholder="如 刘HR" maxLength={64} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                name="contactPhone"
                label="联系电话"
                rules={[
                  { required: true, message: "请输入联系电话" },
                  { pattern: /^\+?[0-9\-() ]{6,20}$/, message: "联系电话格式不正确" },
                ]}
              >
                <Input placeholder="如 010-88886666" maxLength={20} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                name="email"
                label="联系邮箱"
                rules={[{ type: "email", message: "邮箱格式不正确" }]}
              >
                <Input placeholder="用于接收审核与通知" maxLength={255} allowClear />
              </Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item
                name="description"
                label="企业简介"
                rules={[{ max: 2000, message: "企业简介不能超过 2000 字" }]}
              >
                <Input.TextArea
                  rows={5}
                  showCount
                  maxLength={2000}
                  placeholder="介绍企业业务方向、培养体系与雇主品牌，展示给学生"
                />
              </Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item label="营业执照（只读预览）">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    flexWrap: "wrap",
                    padding: "14px 16px",
                    border: "1px dashed #cbd5e1",
                    borderRadius: 8,
                    color: "#64748b",
                  }}
                >
                  <Space size={8}>
                    <FileImageOutlined style={{ fontSize: 18, color: "#0369a1" }} />
                    <span>{profile.license.fileName ?? "营业执照扫描件"}</span>
                    {profile.status === "ACTIVE" && (
                      <Tag color="green" style={{ marginInlineEnd: 0 }}>
                        已认证
                      </Tag>
                    )}
                  </Space>
                  <Button type="link" size="small" onClick={() => window.open(profile.license.url)}>
                    查看原件
                  </Button>
                </div>
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Card>
    </div>
  );
}
