import { useState } from "react";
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
  Typography,
  Upload,
} from "antd";
import type { UploadFile } from "antd/es/upload/interface";
import type { UploadRequestOption } from "rc-upload/lib/interface";
import { InboxOutlined, SafetyOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import type {
  EnterpriseRegisterPayload,
  EnterpriseRegisterResult,
  LicenseUploadResult,
} from "../api/enterprise";
import { INDUSTRY_OPTIONS } from "../api/enterprise";

const { Text, Title } = Typography;
const { Dragger } = Upload;

interface RegisterFormValues {
  username: string;
  password: string;
  confirm: string;
  name: string;
  unifiedSocialCreditCode: string;
  industry?: string;
  scale?: string;
  contactName: string;
  contactPhone: string;
  email?: string;
}

/**
 * P03 企业注册认证（对应原型 #company-register）：
 * 1. 营业执照先上传 MinIO（/enterprise/licenses），得到 objectKey；
 * 2. 提交企业信息（/enterprise/register）进入就业办待审核；
 * 3. 提交成功展示等待审核提示，不自动登录（账号激活后方可登录）。
 */
export function CompanyRegisterPage() {
  const [form] = Form.useForm<RegisterFormValues>();
  const [licenseFile, setLicenseFile] = useState<UploadFile | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const { message } = App.useApp();
  const navigate = useNavigate();

  /** 上传营业执照：走自定义请求，把文件 POST 到后端并转存 MinIO */
  const uploadLicense = async (options: UploadRequestOption) => {
    const { file, onSuccess, onError } = options;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file as File);
      const { data } = await api.post<LicenseUploadResult>("/enterprise/licenses", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const uploadFile: UploadFile = {
        uid: data.objectKey,
        name: data.fileName,
        status: "done",
        response: data,
      };
      setLicenseFile(uploadFile);
      onSuccess?.(data, undefined as never);
    } catch (err) {
      setLicenseFile(null);
      onError?.(err as Error);
    } finally {
      setUploading(false);
    }
  };

  const finish = async (values: RegisterFormValues) => {
    if (!licenseFile?.response) {
      void message.error("请先上传营业执照扫描件");
      return;
    }
    if (values.password !== values.confirm) {
      void message.error("两次输入的密码不一致");
      return;
    }
    setSubmitting(true);
    try {
      const license = licenseFile.response as LicenseUploadResult;
      const payload: EnterpriseRegisterPayload = {
        username: values.username,
        password: values.password,
        name: values.name,
        unifiedSocialCreditCode: values.unifiedSocialCreditCode,
        industry: values.industry,
        scale: (values.scale as EnterpriseRegisterPayload["scale"]) || undefined,
        contactName: values.contactName,
        contactPhone: values.contactPhone,
        email: values.email,
        license: {
          objectKey: license.objectKey,
          fileName: license.fileName,
          mimeType: license.mimeType,
          size: license.size,
        },
      };
      const { data } = await api.post<EnterpriseRegisterResult>("/enterprise/register", payload);
      void message.success(data.message);
      setSubmitted(true);
    } catch {
      // 错误提示由 axios 拦截器统一弹出（账号/企业名/信用代码重复等）
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div style={{ display: "flex", justifyContent: "center", paddingTop: 40 }}>
        <Card style={{ width: 560, textAlign: "center", border: "1px solid #0369a1" }}>
          <SafetyOutlined style={{ fontSize: 48, color: "#0369a1" }} />
          <Title level={4} style={{ marginTop: 16 }}>
            注册申请已提交
          </Title>
          <Text type="secondary">
            就业办将在 1-3 个工作日内完成审核，审核结果将通过邮件与站内消息通知。
            <br />
            审核通过后即可使用企业账号登录发布岗位。
          </Text>
          <div style={{ marginTop: 24 }}>
            <Button type="primary" onClick={() => navigate("/login")}>
              返回登录
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 860, margin: "0 auto" }}>
      <div style={{ marginBottom: 16 }}>
        <Title level={4} style={{ marginBottom: 4 }}>
          企业注册认证
        </Title>
        <Text type="secondary">提交营业执照与企业信息，审核通过后可发布岗位</Text>
      </div>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="审核流程"
        description="提交后进入就业办审核 → 审核通过后账号激活；驳回时会在登录页提示驳回理由，可修改后重新提交。"
      />

      <Card>
        <Form<RegisterFormValues>
          form={form}
          layout="vertical"
          onFinish={finish}
          autoComplete="off"
        >
          <Row gutter={24}>
            <Col xs={24} md={12}>
              <Form.Item
                label="登录账号"
                name="username"
                rules={[
                  { required: true, message: "请输入登录账号" },
                  {
                    pattern: /^[a-zA-Z0-9][a-zA-Z0-9_-]{3,63}$/,
                    message: "4-64 位字母、数字、- 或 _，以字母或数字开头",
                  },
                ]}
                extra="登录用，注册后不可修改"
              >
                <Input placeholder="如 star-tech" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="登录密码"
                name="password"
                rules={[
                  { required: true, message: "请输入密码" },
                  { min: 8, message: "密码至少 8 位" },
                  { pattern: /^(?=.*[A-Za-z])(?=.*\d).+$/, message: "须同时包含字母和数字" },
                ]}
              >
                <Input.Password placeholder="≥8 位，含字母和数字" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="确认密码"
                name="confirm"
                rules={[{ required: true, message: "请再次输入密码" }]}
              >
                <Input.Password placeholder="再次输入密码" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="企业名称"
                name="name"
                rules={[{ required: true, message: "请输入企业全称" }]}
                extra="与营业执照一致，审核通过后不可修改"
              >
                <Input placeholder="营业执照上的企业全称" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="统一社会信用代码"
                name="unifiedSocialCreditCode"
                rules={[
                  { required: true, message: "请输入统一社会信用代码" },
                  {
                    pattern: /^[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}$/,
                    message: "18 位统一社会信用代码格式不正确",
                  },
                ]}
              >
                <Input placeholder="18 位代码" maxLength={18} />
              </Form.Item>
            </Col>
            <Col xs={24} md={6}>
              <Form.Item label="行业" name="industry">
                <Select placeholder="选择行业" allowClear options={INDUSTRY_OPTIONS} />
              </Form.Item>
            </Col>
            <Col xs={24} md={6}>
              <Form.Item label="企业规模" name="scale">
                <Select
                  placeholder="选择规模"
                  allowClear
                  options={[
                    { value: "UNDER_20", label: "20 人以下" },
                    { value: "SIZE_20_100", label: "20-100 人" },
                    { value: "SIZE_100_500", label: "100-500 人" },
                    { value: "OVER_500", label: "500 人以上" },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="联系人"
                name="contactName"
                rules={[{ required: true, message: "请输入联系人姓名" }]}
              >
                <Input placeholder="姓名" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="联系电话"
                name="contactPhone"
                rules={[
                  { required: true, message: "请输入联系电话" },
                  { pattern: /^\+?[0-9\-() ]{6,20}$/, message: "联系电话格式不正确" },
                ]}
              >
                <Input placeholder="手机号或座机" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="联系邮箱"
                name="email"
                rules={[{ type: "email", message: "邮箱格式不正确" }]}
                extra="用于接收审核结果通知（选填）"
              >
                <Input placeholder="name@company.com" />
              </Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item
                label="营业执照扫描件"
                required
                extra="支持 JPG/PNG/PDF，≤5MB；仅就业办审核时可见"
              >
                <Dragger
                  maxCount={1}
                  customRequest={uploadLicense}
                  fileList={licenseFile ? [licenseFile] : []}
                  accept=".jpg,.jpeg,.png,.pdf"
                  beforeUpload={(file) => {
                    const okType = ["image/jpeg", "image/png", "application/pdf"].includes(
                      file.type,
                    );
                    if (!okType) {
                      void message.error("仅支持 JPG/PNG/PDF 格式");
                      return Upload.LIST_IGNORE;
                    }
                    if (file.size > 5 * 1024 * 1024) {
                      void message.error("文件不能超过 5MB");
                      return Upload.LIST_IGNORE;
                    }
                    return true;
                  }}
                  onRemove={() => setLicenseFile(null)}
                >
                  <p className="ant-upload-drag-icon">
                    <InboxOutlined />
                  </p>
                  <p className="ant-upload-text">点击或拖拽上传营业执照</p>
                  <p className="ant-upload-hint">提交认证前需完成上传（JPG/PNG/PDF）</p>
                </Dragger>
              </Form.Item>
            </Col>
          </Row>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <Button onClick={() => navigate("/login")}>取消</Button>
            <Button type="primary" htmlType="submit" loading={submitting || uploading}>
              提交认证
            </Button>
          </div>
        </Form>
      </Card>
    </div>
  );
}
