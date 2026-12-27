import { App, Button, Card, Col, DatePicker, Descriptions, Empty, Form, Input, Row, Select, Space } from "antd";
import { PlusOutlined, SaveOutlined } from "@ant-design/icons";
import type { Dayjs } from "dayjs";
import { GRADE_STAGE_OPTIONS } from "../../api/student";
import {
  DEGREE_OPTIONS,
  GENDER_OPTIONS,
  resumeApi,
  type BasicInfo,
  type EducationExperience,
} from "./resume.api";

const { RangePicker } = DatePicker;

/** YYYY-MM（dayjs → 字符串） */
function toMonth(d: Dayjs): string {
  return d.format("YYYY-MM");
}

/**
 * Tab 1 基本信息（F2-01）：性别/手机号/个人简介/培养阶段（T17 可选维护）可编辑；
 * 姓名、学号、校内邮箱、学历、入学/毕业年份注册后锁定（原型 P11 灰显不可修改）。
 * 保存返回完整 ResumeView，直接复用响应无需二次刷新完整度（契约 v1.1 API-3）。
 */
export function BasicInfoTab({
  basicInfo,
  onSaved,
}: {
  basicInfo: BasicInfo;
  onSaved: (view: Awaited<ReturnType<typeof resumeApi.get>>["data"]) => void;
}) {
  const [form] = Form.useForm();
  const { message } = App.useApp();

  const save = async () => {
    try {
      const values = await form.validateFields();
      const res = await resumeApi.updateBasicInfo({
        gender: values.gender,
        phone: values.phone || undefined,
        summary: values.summary || undefined,
        gradeStage: values.gradeStage || undefined,
      });
      onSaved(res.data);
      message.success("基本信息已保存");
    } catch {
      // 校验错误由表单提示；后端错误由拦截器提示
    }
  };

  return (
    <Form
      form={form}
      layout="vertical"
      initialValues={{
        gender: basicInfo.gender,
        phone: basicInfo.phone ?? "",
        summary: basicInfo.summary ?? "",
        gradeStage: basicInfo.gradeStage,
      }}
    >
      <Row gutter={24}>
        <Col xs={24} md={12}>
          <Form.Item label="姓名">
            <Input value={basicInfo.name} disabled />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item label="性别" name="gender">
            <Select options={GENDER_OPTIONS} />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item label="学号（不可修改）">
            <Input value={basicInfo.studentNo} disabled />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item label="校内邮箱（不可修改）">
            <Input value={basicInfo.email ?? ""} disabled />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item
            label="手机号"
            name="phone"
            rules={[{ pattern: /^\+?[0-9\-() ]{6,20}$/, message: "手机号格式不正确" }]}
          >
            <Input placeholder="请输入手机号" maxLength={20} />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item label="专业（不可修改）">
            <Input value={basicInfo.major} disabled />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item label="学历（不可修改）">
            <Select
              value={basicInfo.degree}
              options={DEGREE_OPTIONS}
              disabled
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item
            label="培养阶段 / 年级"
            name="gradeStage"
            extra="进入毕业学年自动开启企业双向匹配，可手动提前开启"
          >
            <Select options={GRADE_STAGE_OPTIONS} placeholder="请选择培养阶段 / 年级" />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item label="入学 / 毕业年份（不可修改）">
            <Input
              value={`${basicInfo.enrollmentYear} - ${basicInfo.graduationYear}`}
              disabled
            />
          </Form.Item>
        </Col>
        <Col span={24}>
          <Form.Item label="个人简介" name="summary">
            <Input.TextArea
              rows={4}
              maxLength={1000}
              showCount
              placeholder="自我评价、求职优势等（选填）"
            />
          </Form.Item>
        </Col>
      </Row>
      <Space>
        <Button type="primary" icon={<SaveOutlined />} onClick={() => void save()}>
          保存基本信息
        </Button>
      </Space>
    </Form>
  );
}

/**
 * Tab 2 教育经历（F2-02）：学校、专业、学历、起止时间、GPA（可选）；列表增删改。
 */
export function EducationTab({
  items,
  onSaved,
}: {
  items: EducationExperience[];
  onSaved: (view: Awaited<ReturnType<typeof resumeApi.get>>["data"]) => void;
}) {
  const [form] = Form.useForm();
  const { message } = App.useApp();

  // Form.List 的初始值随外部数据加载后手动同步（仅在首次挂载时为空数组）
  if (form.getFieldValue("items") === undefined) {
    form.setFieldValue("items", items);
  }

  const save = async () => {
    try {
      const values = await form.validateFields();
      const res = await resumeApi.replaceEducation(
        (values.items as Array<{
          school: string;
          major: string;
          degree: string;
          range: [Dayjs, Dayjs];
          gpa?: number;
        }>).map((i) => ({
          school: i.school,
          major: i.major,
          degree: i.degree,
          startDate: toMonth(i.range[0]),
          endDate: toMonth(i.range[1]),
          ...(i.gpa !== undefined && i.gpa !== null ? { gpa: i.gpa } : {}),
        })),
      );
      onSaved(res.data);
      message.success("教育经历已保存");
    } catch {
      // 校验错误由表单提示
    }
  };

  return (
    <Form form={form} layout="vertical">
      <Form.List name="items">
        {(fields, { add, remove }) => (
          <>
            {fields.length === 0 && (
              <Empty description="暂无教育经历，点击下方按钮新增" style={{ padding: "12px 0" }} />
            )}
            {fields.map((field) => (
              <Card
                key={field.key}
                size="small"
                title={`教育经历 ${field.name + 1}`}
                extra={
                  <Button type="text" danger size="small" onClick={() => remove(field.name)}>
                    删除
                  </Button>
                }
                style={{ marginBottom: 12 }}
              >
                <Row gutter={16}>
                  <Col xs={24} md={12}>
                    <Form.Item
                      label="学校"
                      name={[field.name, "school"]}
                      rules={[{ required: true, message: "请输入学校名称" }, { max: 120, message: "不能超过 120 字" }]}
                    >
                      <Input placeholder="如：本校" maxLength={120} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item
                      label="专业"
                      name={[field.name, "major"]}
                      rules={[{ required: true, message: "请输入专业" }, { max: 120, message: "不能超过 120 字" }]}
                    >
                      <Input placeholder="如：计算机科学与技术" maxLength={120} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item label="学历" name={[field.name, "degree"]} rules={[{ required: true, message: "请选择学历" }]}>
                      <Select options={DEGREE_OPTIONS} placeholder="请选择学历" />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item
                      label="起止时间"
                      name={[field.name, "range"]}
                      rules={[
                        { required: true, message: "请选择起止时间" },
                        {
                          validator: (_, value: [Dayjs, Dayjs] | undefined) => {
                            if (!value || !value[0] || !value[1]) return Promise.resolve();
                            if (value[1].isBefore(value[0])) {
                              return Promise.reject(new Error("结束时间须晚于开始时间"));
                            }
                            return Promise.resolve();
                          },
                        },
                      ]}
                    >
                      <RangePicker
                        picker="month"
                        style={{ width: "100%" }}
                        placeholder={["开始时间", "结束时间"]}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item label="GPA（可选）" name={[field.name, "gpa"]} rules={[{ type: "number", min: 0, max: 5, message: "GPA 应在 0-5 之间" }]}>
                      <Input type="number" step="0.01" min={0} max={5} placeholder="如：3.6" />
                    </Form.Item>
                  </Col>
                </Row>
              </Card>
            ))}
            <Space>
              <Button icon={<PlusOutlined />} onClick={() => add()}>
                新增一段教育经历
              </Button>
              <Button type="primary" icon={<SaveOutlined />} onClick={() => void save()}>
                保存教育经历
              </Button>
            </Space>
          </>
        )}
      </Form.List>
    </Form>
  );
}

/** 教育经历只读展示（供预览等场景复用） */
export function EducationSummary({ items }: { items: EducationExperience[] }) {
  return (
    <Descriptions column={1} size="small">
      {items.map((e, i) => (
        <Descriptions.Item key={i} label={`经历 ${i + 1}`}>
          {`${e.school} · ${e.major} · ${e.degree} · ${e.startDate} ~ ${e.endDate}${e.gpa != null ? ` · GPA ${e.gpa}` : ""}`}
        </Descriptions.Item>
      ))}
    </Descriptions>
  );
}
