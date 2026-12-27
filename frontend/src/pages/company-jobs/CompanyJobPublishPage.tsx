import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Spin,
  Typography,
} from "antd";
import {
  CloudUploadOutlined,
  EyeOutlined,
  LeftOutlined,
  SaveOutlined,
} from "@ant-design/icons";
import type { Dayjs } from "dayjs";
import dayjs from "dayjs";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../../api/client";
import type {
  EducationLevel,
  EmploymentType,
  JobActionResult,
  JobOwnDetail,
  JobUpsertPayload,
} from "../../api/job";
import {
  CITY_OPTIONS,
  EDUCATION_LEVEL_LABELS,
  EDUCATION_LEVEL_OPTIONS,
  EMPLOYMENT_TYPE_LABELS,
  EMPLOYMENT_TYPE_OPTIONS,
  SKILL_TAG_SUGGESTIONS,
  formatSalary,
} from "../../api/job";

const { Text, Title } = Typography;

interface PublishFormValues {
  title: string;
  description: string;
  salaryMin: number;
  salaryMax: number;
  location: string;
  city?: string;
  educationRequirement?: EducationLevel;
  majorRequirement?: string;
  skillTags?: string[];
  employmentType?: EmploymentType;
  headcount?: number;
  deadline?: Dayjs;
}

/** 编辑模式允许的岗位状态（F3-03：仅草稿/驳回可编辑） */
const EDITABLE_STATUSES = ["DRAFT", "REJECTED"];

/**
 * P22 岗位发布（对应原型 #page-company-publish，F3-02），复用为 P23 编辑入口：
 * - 结构化字段：岗位名称、职责要求、薪资范围、工作地点/城市、学历要求、专业要求、
 *   技能标签（多选）、工作性质、招聘人数、截止时间；企业信息取登录企业认证资料；
 * - 保存草稿（action=DRAFT，允许不完整）/ 提交审核（action=SUBMIT，必填齐全 + 截止时间晚于当前）；
 * - 编辑模式回填草稿/驳回岗位，驳回时展示驳回理由；
 * - 预览抽屉展示提交后的岗位卡片效果。
 */
export function CompanyJobPublishPage() {
  const { id } = useParams<{ id?: string }>();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const [form] = Form.useForm<PublishFormValues>();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [current, setCurrent] = useState<JobOwnDetail | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const { message } = App.useApp();

  // 编辑模式：加载岗位回填
  const loadJob = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const { data: res } = await api.get<JobOwnDetail>(`/jobs/mine/${id}`);
      setCurrent(res);
      if (!EDITABLE_STATUSES.includes(res.status)) {
        void message.warning("该岗位当前状态不可编辑");
        navigate("/company/jobs", { replace: true });
        return;
      }
      form.setFieldsValue({
        title: res.title,
        description: res.description,
        salaryMin: res.salaryMin ?? undefined,
        salaryMax: res.salaryMax ?? undefined,
        location: res.location,
        city: res.city ?? undefined,
        educationRequirement: res.educationRequirement,
        majorRequirement: res.majorRequirement ?? undefined,
        skillTags: res.skillTags,
        employmentType: res.employmentType,
        headcount: res.headcount ?? undefined,
        deadline: res.deadline ? dayjs(res.deadline) : undefined,
      });
    } catch {
      navigate("/company/jobs", { replace: true });
    } finally {
      setLoading(false);
    }
  }, [form, id, message, navigate]);

  useEffect(() => {
    void loadJob();
  }, [loadJob]);

  /** 组装请求体；必填校验由后端在 SUBMIT 时把关，前端先做基础提示 */
  const buildPayload = (values: PublishFormValues, action: JobUpsertPayload["action"]): JobUpsertPayload => ({
    title: values.title?.trim(),
    description: values.description?.trim(),
    salaryMin: values.salaryMin,
    salaryMax: values.salaryMax,
    location: values.location?.trim(),
    city: values.city,
    educationRequirement: values.educationRequirement ?? "ANY",
    majorRequirement: values.majorRequirement?.trim() || undefined,
    skillTags: values.skillTags ?? [],
    employmentType: values.employmentType ?? "FULL_TIME",
    headcount: values.headcount,
    deadline: values.deadline ? values.deadline.toISOString() : undefined,
    action,
  });

  const save = async (action: "DRAFT" | "SUBMIT") => {
    // 草稿只校验已填字段的格式；提交审核时前端先校验必填（后端兜底）
    const filledKeys = (
      Object.keys(form.getFieldsValue()) as Array<keyof PublishFormValues>
    ).filter((k) => {
      const v = form.getFieldValue(k);
      return v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0);
    });
    const values = await (action === "SUBMIT"
      ? form.validateFields()
      : form.validateFields(filledKeys));
    if (action === "SUBMIT") {
      const missing: string[] = [];
      if (!values.title?.trim()) missing.push("岗位名称");
      if (!values.description?.trim()) missing.push("职责要求");
      if (!values.location?.trim()) missing.push("工作地点");
      if (values.salaryMin == null || values.salaryMax == null) missing.push("薪资范围");
      if (!values.deadline) missing.push("截止时间");
      if (missing.length > 0) {
        void message.error(`请先填写：${missing.join("、")}`);
        return;
      }
      if (values.deadline && values.deadline.isBefore(dayjs())) {
        void message.error("截止时间必须晚于当前时间");
        return;
      }
    }

    setSaving(true);
    try {
      const payload = buildPayload(values, action);
      const { data: res } = editing
        ? await api.put<JobActionResult>(`/jobs/${id}`, payload)
        : await api.post<JobActionResult>("/jobs", payload);
      void message.success(res.message);
      navigate("/company/jobs");
    } catch {
      // 校验失败或请求失败：表单/拦截器已提示
    } finally {
      setSaving(false);
    }
  };

  const previewValues = () => {
    const v = form.getFieldsValue();
    return (
      <Descriptions column={1} size="small" bordered>
        <Descriptions.Item label="岗位名称">{v.title || "-"}</Descriptions.Item>
        <Descriptions.Item label="企业">{current?.companyName ?? "当前认证企业"}</Descriptions.Item>
        <Descriptions.Item label="薪资">{formatSalary(v.salaryMin ?? null, v.salaryMax ?? null)}</Descriptions.Item>
        <Descriptions.Item label="工作地点">{v.location || "-"}</Descriptions.Item>
        <Descriptions.Item label="学历 / 专业">
          {EDUCATION_LEVEL_LABELS[v.educationRequirement ?? "ANY"]}
          {v.majorRequirement ? ` · ${v.majorRequirement}` : ""}
        </Descriptions.Item>
        <Descriptions.Item label="工作性质">{EMPLOYMENT_TYPE_LABELS[v.employmentType ?? "FULL_TIME"]}</Descriptions.Item>
        <Descriptions.Item label="截止时间">{v.deadline ? v.deadline.format("YYYY-MM-DD") : "-"}</Descriptions.Item>
        <Descriptions.Item label="技能标签">
          {v.skillTags?.length ? v.skillTags.join("、") : "未填写"}
        </Descriptions.Item>
        <Descriptions.Item label="职责要求">
          <div style={{ whiteSpace: "pre-wrap" }}>{v.description || "-"}</div>
        </Descriptions.Item>
      </Descriptions>
    );
  };

  return (
    <div style={{ maxWidth: 960, margin: "0 auto" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 16,
        }}
      >
        <Space>
          <Button icon={<LeftOutlined />} onClick={() => navigate("/company/jobs")}>
            返回
          </Button>
          <div>
            <Title level={4} style={{ marginBottom: 4 }}>
              {editing ? "编辑岗位" : "发布岗位"}
            </Title>
            <Text type="secondary">
              {editing ? "修改岗位信息后保存或重新提交审核" : "填写岗位信息，提交就业办审核后发布"}
            </Text>
          </div>
        </Space>
        <Button icon={<EyeOutlined />} onClick={() => setPreviewOpen(true)}>
          预览
        </Button>
      </div>

      {editing && current?.status === "REJECTED" && current.rejectionReason && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={`审核驳回：${current.rejectionReason}`}
          description="请根据驳回理由修改岗位信息后重新提交审核。"
        />
      )}

      <Spin spinning={loading}>
        <Card>
          <Form
            form={form}
            layout="vertical"
            initialValues={{
              educationRequirement: "ANY",
              employmentType: "FULL_TIME",
              skillTags: [],
            }}
          >
            <Row gutter={24}>
              <Col span={12}>
                <Form.Item
                  label="岗位名称"
                  name="title"
                  rules={[
                    { required: true, message: "请输入岗位名称" },
                    { max: 200, message: "岗位名称不能超过 200 字" },
                  ]}
                >
                  <Input placeholder="如 Java开发工程师" />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item
                  label="工作地点"
                  name="location"
                  rules={[
                    { required: true, message: "请输入工作地点" },
                    { max: 120, message: "工作地点不能超过 120 字" },
                  ]}
                >
                  <Input placeholder="如 北京市海淀区中关村软件园" />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item label="所在城市（用于筛选与地点匹配）" name="city">
                  <Select allowClear placeholder="选择城市" options={CITY_OPTIONS} showSearch />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item label="工作性质" name="employmentType">
                  <Select options={EMPLOYMENT_TYPE_OPTIONS} />
                </Form.Item>
              </Col>
              <Col span={24}>
                <Form.Item
                  label="职责要求"
                  name="description"
                  rules={[
                    { required: true, message: "请描述岗位职责与任职要求" },
                    { max: 10000, message: "职责要求不能超过 10000 字" },
                  ]}
                >
                  <Input.TextArea rows={6} placeholder="描述岗位职责与任职要求（如熟悉的技术栈、项目经验要求等）" />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item label="学历要求" name="educationRequirement">
                  <Select options={EDUCATION_LEVEL_OPTIONS} />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item label="专业要求" name="majorRequirement">
                  <Input placeholder="如 计算机相关（留空表示不限）" maxLength={200} />
                </Form.Item>
              </Col>
              <Col span={24}>
                <Form.Item label="技能标签（输入或选择，回车确认，最多 20 个）" name="skillTags">
                  <Select mode="tags" placeholder="如 Java、Spring Boot、MySQL" options={SKILL_TAG_SUGGESTIONS} />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item
                  label="薪资下限（元/月）"
                  name="salaryMin"
                  rules={[{ required: true, message: "请输入薪资下限" }]}
                >
                  <InputNumber min={1} max={1000000} style={{ width: "100%" }} placeholder="15000" />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item
                  label="薪资上限（元/月）"
                  name="salaryMax"
                  dependencies={["salaryMin"]}
                  rules={[
                    { required: true, message: "请输入薪资上限" },
                    ({ getFieldValue }) => ({
                      validator(_, value) {
                        const min = getFieldValue("salaryMin");
                        if (value == null || min == null || value >= min) return Promise.resolve();
                        return Promise.reject(new Error("薪资上限不能低于薪资下限"));
                      },
                    }),
                  ]}
                >
                  <InputNumber min={1} max={1000000} style={{ width: "100%" }} placeholder="25000" />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item label="招聘人数" name="headcount">
                  <InputNumber min={1} max={10000} style={{ width: "100%" }} placeholder="选填" />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item
                  label="投递截止时间"
                  name="deadline"
                  rules={[
                    { required: true, message: "请选择投递截止时间" },
                    {
                      validator(_, value: Dayjs | undefined) {
                        if (!value || value.isAfter(dayjs())) return Promise.resolve();
                        return Promise.reject(new Error("截止时间必须晚于当前时间"));
                      },
                    },
                  ]}
                >
                  <DatePicker
                    style={{ width: "100%" }}
                    disabledDate={(d) => d.isBefore(dayjs().startOf("day"))}
                    placeholder="选择日期"
                  />
                </Form.Item>
              </Col>
            </Row>
            <Space style={{ marginTop: 8 }}>
              <Button
                icon={<SaveOutlined />}
                loading={saving}
                onClick={() => void save("DRAFT")}
              >
                保存草稿
              </Button>
              <Button
                type="primary"
                icon={<CloudUploadOutlined />}
                loading={saving}
                onClick={() => void save("SUBMIT")}
              >
                提交审核
              </Button>
              <Text type="secondary">
                提交后进入就业办审核队列，审核结果将通过站内消息通知；仅已发布岗位进入岗位库参与匹配。
              </Text>
            </Space>
          </Form>
        </Card>
      </Spin>

      <Drawer title="岗位预览" width={480} open={previewOpen} onClose={() => setPreviewOpen(false)}>
        {previewValues()}
      </Drawer>
    </div>
  );
}
