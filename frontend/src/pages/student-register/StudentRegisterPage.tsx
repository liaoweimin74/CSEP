import { useEffect, useState } from "react";
import {
  Button,
  Card,
  Checkbox,
  Col,
  Form,
  Input,
  Popover,
  Row,
  Select,
  Typography,
  App,
} from "antd";
import { SafetyCertificateOutlined, MailOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import { GRADE_STAGE_OPTIONS, type TrainingStage } from "../../api/student";

const { Text, Title } = Typography;

/** 学历选项（与后端 EducationLevel 中学生可选值一致） */
const DEGREE_OPTIONS = [
  { value: "ASSOCIATE", label: "专科" },
  { value: "BACHELOR", label: "本科" },
  { value: "MASTER", label: "硕士" },
  { value: "DOCTORATE", label: "博士" },
];

/** 入学/毕业年份下拉：近 8 年入学 */
function yearOptions(): number[] {
  const current = new Date().getFullYear();
  const years: number[] = [];
  for (let y = current + 1; y >= current - 7; y--) years.push(y);
  return years;
}

interface RegisterResponse {
  status: string;
  message: string;
  studentNo: string;
}

/**
 * P02 学生注册认证（对应原型 #page-student-register）：
 * 学号 + 校内邮箱验证码注册，提交后进入就业办审核（PENDING_REVIEW）。
 * T17（F1-01）：新增「培养阶段 / 年级」必选项（8 值枚举，落 students.grade_stage）。
 * 路由（协调会话接线）：/register/student（公开页面，仿 /login 放置在 BasicLayout 之外）。
 */
export function StudentRegisterPage() {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const navigate = useNavigate();
  const { message } = App.useApp();

  // 发送验证码 60 秒倒计时
  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  /** 发送校内邮箱验证码：先校验学号与邮箱两个字段 */
  const sendCode = async () => {
    try {
      const { studentNo, email } = await form.validateFields(["studentNo", "email"]);
      setSending(true);
      await api.post("/students/register/code", { studentNo, email });
      message.success("验证码已发送，请登录校内邮箱查收（10 分钟内有效）");
      setCountdown(60);
    } catch {
      // 字段校验错误 / 后端报错（占用、限流、非校内邮箱）由拦截器或表单提示
    } finally {
      setSending(false);
    }
  };

  /** 提交注册：成功后跳登录页 */
  const finish = async (values: {
    studentNo: string;
    name: string;
    email: string;
    code: string;
    major: string;
    degree: string;
    gradeStage: TrainingStage;
    enrollmentYear: number;
    graduationYear: number;
    password: string;
    agreement: boolean;
  }) => {
    setLoading(true);
    try {
      const { data } = await api.post<RegisterResponse>("/students/register", {
        studentNo: values.studentNo,
        name: values.name,
        email: values.email,
        code: values.code,
        major: values.major,
        degree: values.degree,
        gradeStage: values.gradeStage,
        enrollmentYear: values.enrollmentYear,
        graduationYear: values.graduationYear,
        password: values.password,
      });
      message.success(data.message || "提交成功，等待就业办审核");
      navigate("/login", { replace: true });
    } catch {
      // 错误提示由 axios 拦截器统一弹出（学号/邮箱占用、验证码错误等）
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        minHeight: "calc(100vh - 24px)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        paddingTop: 32,
        background: "linear-gradient(135deg, #e0f2fe 0%, #f8fafc 100%)",
        borderRadius: 12,
      }}
    >
      <div style={{ width: "100%", maxWidth: 860 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            marginBottom: 16,
          }}
        >
          <div>
            <Title level={4} style={{ margin: 0, color: "#0c4a6e" }}>
              学生注册认证
            </Title>
            <Text type="secondary">填写学号与校内邮箱，提交后进入就业办审核</Text>
          </div>
          <Select
            size="small"
            disabled
            value="step1"
            style={{ width: 120 }}
            options={[{ value: "step1", label: "步骤 1 / 2 · 信息填写" }]}
          />
        </div>

        <Card style={{ border: "1px solid #0369a1" }}>
          <Form
            form={form}
            layout="vertical"
            onFinish={finish}
            autoComplete="off"
            onValuesChange={(changed) => {
              // 选择入学年份后默认毕业年份 = 入学 + 4（可修改）
              if (changed.enrollmentYear) {
                const grad = form.getFieldValue("graduationYear") as number | undefined;
                if (!grad) {
                  form.setFieldValue("graduationYear", (changed.enrollmentYear as number) + 4);
                }
              }
            }}
          >
            <Row gutter={24}>
              <Col xs={24} md={12}>
                <Form.Item
                  label="学号"
                  name="studentNo"
                  rules={[
                    { required: true, message: "请输入学号" },
                    { pattern: /^[A-Za-z0-9]{6,32}$/, message: "学号须为 6-32 位字母或数字" },
                  ]}
                  extra="注册后作为登录账号，不可修改"
                >
                  <Input placeholder="如 2023123456" />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item
                  label="姓名"
                  name="name"
                  rules={[{ required: true, message: "请输入真实姓名" }, { max: 64 }]}
                >
                  <Input placeholder="真实姓名" />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item
                  label="校内邮箱"
                  name="email"
                  rules={[
                    { required: true, message: "请输入校内邮箱" },
                    { type: "email", message: "邮箱格式不正确" },
                    {
                      validator: (_, value?: string) =>
                        !value || value.toLowerCase().endsWith(".edu.cn")
                          ? Promise.resolve()
                          : Promise.reject(new Error("请使用以 .edu.cn 结尾的校内邮箱")),
                    },
                  ]}
                >
                  <Input placeholder="name@university.edu.cn" />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item label="邮箱验证码" required>
                  <Input.Group compact>
                    <Form.Item
                      name="code"
                      noStyle
                      rules={[
                        { required: true, message: "请输入验证码" },
                        { pattern: /^\d{6}$/, message: "验证码为 6 位数字" },
                      ]}
                    >
                      <Input
                        style={{ width: "calc(100% - 130px)" }}
                        placeholder="6 位验证码"
                        maxLength={6}
                      />
                    </Form.Item>
                    <Button
                      style={{ width: 130 }}
                      onClick={sendCode}
                      loading={sending}
                      disabled={countdown > 0}
                      icon={<MailOutlined />}
                    >
                      {countdown > 0 ? `${countdown}s 后重发` : "发送验证码"}
                    </Button>
                  </Input.Group>
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item
                  label="专业"
                  name="major"
                  rules={[{ required: true, message: "请输入专业" }, { max: 120 }]}
                >
                  <Input placeholder="如 计算机科学与技术" />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item
                  label="学历"
                  name="degree"
                  rules={[{ required: true, message: "请选择学历" }]}
                >
                  <Select placeholder="请选择学历" options={DEGREE_OPTIONS} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item
                  label="培养阶段 / 年级"
                  name="gradeStage"
                  rules={[{ required: true, message: "请选择培养阶段" }]}
                  extra="低年级默认不参与企业双向匹配；进入毕业学年自动开启，可手动提前开启"
                >
                  <Select placeholder="请选择培养阶段 / 年级" options={GRADE_STAGE_OPTIONS} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item
                  label="入学年份"
                  name="enrollmentYear"
                  rules={[{ required: true, message: "请选择入学年份" }]}
                >
                  <Select placeholder="如 2022" options={yearOptions().map((y) => ({ value: y, label: y }))} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item
                  label="毕业年份"
                  name="graduationYear"
                  rules={[
                    { required: true, message: "请选择毕业年份" },
                    {
                      validator: (_, value?: number) => {
                        const enroll = form.getFieldValue("enrollmentYear") as number | undefined;
                        if (!value || !enroll) return Promise.resolve();
                        return value > enroll
                          ? Promise.resolve()
                          : Promise.reject(new Error("毕业年份须晚于入学年份"));
                      },
                    },
                  ]}
                >
                  <Select placeholder="如 2026" options={yearOptions().map((y) => ({ value: y, label: y }))} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item
                  label="密码"
                  name="password"
                  rules={[
                    { required: true, message: "请输入密码" },
                    {
                      pattern: /^(?=.*[A-Za-z])(?=.*\d).{8,128}$/,
                      message: "至少 8 位，须同时包含字母和数字",
                    },
                  ]}
                >
                  <Input.Password placeholder="至少 8 位，含字母和数字" />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item
                  label="确认密码"
                  name="confirmPassword"
                  dependencies={["password"]}
                  rules={[
                    { required: true, message: "请再次输入密码" },
                    ({ getFieldValue }) => ({
                      validator: (_, value?: string) =>
                        !value || value === getFieldValue("password")
                          ? Promise.resolve()
                          : Promise.reject(new Error("两次输入的密码不一致")),
                    }),
                  ]}
                >
                  <Input.Password placeholder="再次输入" />
                </Form.Item>
              </Col>
              <Col span={24}>
                <Form.Item
                  name="agreement"
                  valuePropName="checked"
                  rules={[
                    {
                      validator: (_, value?: boolean) =>
                        value
                          ? Promise.resolve()
                          : Promise.reject(new Error("请阅读并同意用户协议与隐私政策")),
                    },
                  ]}
                >
                  <Checkbox>
                    我已阅读并同意
                    <Popover content="最小必要收集 + 明示授权 + 可撤回（个保法合规要求）">
                      <a>《用户协议》</a>
                    </Popover>
                    与
                    <Popover content="简历默认仅就业办可见；审核通过后可在隐私设置中调整档位">
                      <a>《隐私政策》</a>
                    </Popover>
                  </Checkbox>
                </Form.Item>
              </Col>
            </Row>
            <Row justify="end">
              <Button type="primary" htmlType="submit" loading={loading} icon={<SafetyCertificateOutlined />} size="large">
                提交认证
              </Button>
            </Row>
          </Form>
        </Card>

        <Card size="small" style={{ marginTop: 16, background: "#eff6ff" }}>
          <Text type="secondary">
            提交后由就业办后台审核，审核通过后方可完善简历并被企业查看；驳回时可查看理由，修改后重新提交。
          </Text>
        </Card>
      </div>
    </div>
  );
}
