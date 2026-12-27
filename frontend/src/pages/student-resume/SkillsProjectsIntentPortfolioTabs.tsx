import { App, Button, Card, Col, DatePicker, Empty, Form, Input, Row, Select, Slider, Space, Tag } from "antd";
import { PlusOutlined, SaveOutlined } from "@ant-design/icons";
import type { Dayjs } from "dayjs";
import {
  EMPLOYMENT_TYPE_OPTIONS,
  PROJECT_TYPE_OPTIONS,
  SKILL_LEVEL_OPTIONS,
  resumeApi,
  type Intention,
  type PortfolioLink,
  type ProjectExperience,
  type Skill,
  type SkillLevel,
  skillLevelLabel,
} from "./resume.api";

const { RangePicker } = DatePicker;

function toMonth(d: Dayjs): string {
  return d.format("YYYY-MM");
}

/** 薪资展示：15000 → 15K */
function toK(n: number): string {
  return `${Math.round(n / 1000)}K`;
}

/**
 * Tab 3 技能（F2-03）：技能名称 + 熟练度（可选），列表增删改；标签展示（原型 P11 tag 样式）。
 */
export function SkillsTab({
  items,
  onSaved,
}: {
  items: Skill[];
  onSaved: (view: Awaited<ReturnType<typeof resumeApi.get>>["data"]) => void;
}) {
  const [form] = Form.useForm();
  const { message } = App.useApp();

  const save = async () => {
    try {
      const values = await form.validateFields();
      const res = await resumeApi.replaceSkills(
        (values.items as Array<{ name: string; level?: SkillLevel }>)
          .filter((i) => i.name && i.name.trim())
          .map((i) => ({
            name: i.name.trim(),
            ...(i.level ? { level: i.level } : {}),
          })),
      );
      onSaved(res.data);
      message.success("技能已保存");
    } catch {
      // 校验错误由表单提示
    }
  };

  return (
    <Form form={form} layout="vertical" initialValues={{ items }}>
      <Form.List name="items">
        {(fields, { add, remove }) => (
          <>
            {items.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                {items.map((s, i) => (
                  <Tag key={i} color="blue" style={{ marginBottom: 4 }}>
                    {s.name}
                    {s.level ? ` · ${skillLevelLabel(s.level)}` : ""}
                  </Tag>
                ))}
              </div>
            )}
            {fields.length === 0 && <Empty description="暂无技能，点击下方按钮添加" style={{ padding: "12px 0" }} />}
            {fields.map((field) => (
              <Row key={field.key} gutter={12} align="middle" style={{ marginBottom: 8 }}>
                <Col flex="220px">
                  <Form.Item
                    name={[field.name, "name"]}
                    noStyle
                    rules={[{ required: true, message: "请输入技能名称" }, { max: 40, message: "不能超过 40 字" }]}
                  >
                    <Input placeholder="如：Java / Spring Boot" maxLength={40} />
                  </Form.Item>
                </Col>
                <Col flex="140px">
                  <Form.Item name={[field.name, "level"]} noStyle>
                    <Select options={SKILL_LEVEL_OPTIONS} placeholder="熟练度（可选）" allowClear />
                  </Form.Item>
                </Col>
                <Col>
                  <Button type="text" danger onClick={() => remove(field.name)}>
                    删除
                  </Button>
                </Col>
              </Row>
            ))}
            <Space>
              <Button icon={<PlusOutlined />} onClick={() => add()}>
                添加一项技能
              </Button>
              <Button type="primary" icon={<SaveOutlined />} onClick={() => void save()}>
                保存技能
              </Button>
            </Space>
          </>
        )}
      </Form.List>
    </Form>
  );
}

/**
 * Tab 4 项目/实习（F2-04）：名称、角色、类型、起止时间、描述、链接（可选）。
 */
export function ProjectsTab({
  items,
  onSaved,
}: {
  items: ProjectExperience[];
  onSaved: (view: Awaited<ReturnType<typeof resumeApi.get>>["data"]) => void;
}) {
  const [form] = Form.useForm();
  const { message } = App.useApp();

  if (form.getFieldValue("items") === undefined) {
    form.setFieldValue("items", items);
  }

  const save = async () => {
    try {
      const values = await form.validateFields();
      const res = await resumeApi.replaceProjects(
        (values.items as Array<{
          name: string;
          role: string;
          type?: "PROJECT" | "INTERNSHIP";
          range: [Dayjs, Dayjs];
          description: string;
          link?: string;
        }>).map((i) => ({
          name: i.name,
          role: i.role,
          ...(i.type ? { type: i.type } : {}),
          startDate: toMonth(i.range[0]),
          endDate: toMonth(i.range[1]),
          description: i.description,
          ...(i.link ? { link: i.link } : {}),
        })),
      );
      onSaved(res.data);
      message.success("项目/实习已保存");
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
              <Empty description="暂无项目/实习经历，点击下方按钮新增" style={{ padding: "12px 0" }} />
            )}
            {fields.map((field) => (
              <Card
                key={field.key}
                size="small"
                title={`经历 ${field.name + 1}`}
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
                      label="名称"
                      name={[field.name, "name"]}
                      rules={[{ required: true, message: "请输入项目/实习名称" }, { max: 80, message: "不能超过 80 字" }]}
                    >
                      <Input placeholder="如：校园二手交易平台" maxLength={80} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={6}>
                    <Form.Item
                      label="角色"
                      name={[field.name, "role"]}
                      rules={[{ required: true, message: "请输入担任角色" }, { max: 40, message: "不能超过 40 字" }]}
                    >
                      <Input placeholder="如：后端开发" maxLength={40} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={6}>
                    <Form.Item label="类型" name={[field.name, "type"]}>
                      <Select options={PROJECT_TYPE_OPTIONS} placeholder="项目 / 实习" allowClear />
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
                      <RangePicker picker="month" style={{ width: "100%" }} placeholder={["开始时间", "结束时间"]} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item label="链接（可选）" name={[field.name, "link"]} rules={[{ type: "url", message: "链接格式不正确" }]}>
                      <Input placeholder="https://github.com/..." maxLength={512} />
                    </Form.Item>
                  </Col>
                  <Col span={24}>
                    <Form.Item
                      label="描述"
                      name={[field.name, "description"]}
                      rules={[{ required: true, message: "请输入项目/实习描述" }, { max: 2000, message: "不能超过 2000 字" }]}
                    >
                      <Input.TextArea rows={3} maxLength={2000} showCount placeholder="项目内容、你的职责与产出" />
                    </Form.Item>
                  </Col>
                </Row>
              </Card>
            ))}
            <Space>
              <Button icon={<PlusOutlined />} onClick={() => add()}>
                新增项目或实习
              </Button>
              <Button type="primary" icon={<SaveOutlined />} onClick={() => void save()}>
                保存项目/实习
              </Button>
            </Space>
          </>
        )}
      </Form.List>
    </Form>
  );
}

/**
 * Tab 5 求职意向（F2-05）：期望岗位方向、期望城市、期望薪资、工作性质——匹配关键字段。
 */
export function IntentionTab({
  intention,
  onSaved,
}: {
  intention: Intention;
  onSaved: (view: Awaited<ReturnType<typeof resumeApi.get>>["data"]) => void;
}) {
  const [form] = Form.useForm();
  const { message } = App.useApp();

  const save = async () => {
    try {
      const values = await form.validateFields();
      const res = await resumeApi.updateIntention({
        expectedJobDirection: values.expectedJobDirection,
        expectedCities: values.expectedCities,
        expectedSalaryMin: values.salaryRange[0],
        expectedSalaryMax: values.salaryRange[1],
        employmentType: values.employmentType,
      });
      onSaved(res.data);
      message.success("求职意向已保存");
    } catch {
      // 校验错误由表单提示
    }
  };

  return (
    <Form
      form={form}
      layout="vertical"
      initialValues={{
        expectedJobDirection: intention.expectedJobDirection ?? "",
        expectedCities: intention.expectedCities,
        salaryRange: [
          intention.expectedSalaryMin ?? 0,
          intention.expectedSalaryMax ?? 0,
        ] as [number, number],
        employmentType: intention.employmentType,
      }}
    >
      <Row gutter={24}>
        <Col xs={24} md={12}>
          <Form.Item
            label="期望岗位方向"
            name="expectedJobDirection"
            rules={[{ required: true, message: "请输入期望岗位方向" }, { max: 120, message: "不能超过 120 字" }]}
          >
            <Input placeholder="如：后端开发 / 前端开发" maxLength={120} />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item label="工作性质" name="employmentType" rules={[{ required: true, message: "请选择工作性质" }]}>
            <Select options={EMPLOYMENT_TYPE_OPTIONS} />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item
            label="期望城市（输入后回车添加，最多 5 个）"
            name="expectedCities"
            rules={[{ required: true, message: "请至少填写一个期望城市" }]}
          >
            <Select mode="tags" placeholder="如：北京" maxCount={5} tokenSeparators={[",", "，"]} />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item
            label="期望薪资范围（元/月）"
            name="salaryRange"
            rules={[
              { required: true, message: "请填写期望薪资范围" },
              {
                validator: (_, value: [number, number] | undefined) => {
                  if (!value || value[0] == null || value[1] == null) return Promise.resolve();
                  if (value[1] < value[0]) {
                    return Promise.reject(new Error("薪资上限不能低于下限"));
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            <Slider range min={0} max={50000} step={500} marks={{ 0: "0", 10000: "10K", 20000: "20K", 30000: "30K", 50000: "50K" }} style={{ marginTop: 8 }} />
          </Form.Item>
        </Col>
      </Row>
      <Button type="primary" icon={<SaveOutlined />} onClick={() => void save()}>
        保存求职意向
      </Button>
    </Form>
  );
}

/** 求职意向只读摘要（供其它 Tab 提示展示） */
export function IntentionSummary({ intention }: { intention: Intention }) {
  if (!intention.expectedJobDirection) return null;
  const salary =
    intention.expectedSalaryMin != null && intention.expectedSalaryMax != null
      ? `${toK(intention.expectedSalaryMin)}-${toK(intention.expectedSalaryMax)}`
      : "";
  return (
    <span>
      {intention.expectedJobDirection} · {intention.expectedCities.join("/")} · {salary} ·{" "}
      {EMPLOYMENT_TYPE_OPTIONS.find((o) => o.value === intention.employmentType)?.label}
    </span>
  );
}

/**
 * Tab 6 作品链接（F2-06）：名称 + URL，URL 格式校验，可添加多条。
 */
export function PortfolioTab({
  items,
  onSaved,
}: {
  items: PortfolioLink[];
  onSaved: (view: Awaited<ReturnType<typeof resumeApi.get>>["data"]) => void;
}) {
  const [form] = Form.useForm();
  const { message } = App.useApp();

  if (form.getFieldValue("items") === undefined) {
    form.setFieldValue("items", items);
  }

  const save = async () => {
    try {
      const values = await form.validateFields();
      const res = await resumeApi.replacePortfolio(values.items as PortfolioLink[]);
      onSaved(res.data);
      message.success("作品链接已保存");
    } catch {
      // 校验错误由表单提示
    }
  };

  return (
    <Form form={form} layout="vertical">
      <Form.List name="items">
        {(fields, { add, remove }) => (
          <>
            {fields.length === 0 && <Empty description="暂无作品链接，点击下方按钮添加" style={{ padding: "12px 0" }} />}
            {fields.map((field) => (
              <Row key={field.key} gutter={12} align="middle" style={{ marginBottom: 8 }}>
                <Col flex="240px">
                  <Form.Item
                    name={[field.name, "name"]}
                    noStyle
                    rules={[{ required: true, message: "请输入作品名称" }, { max: 80, message: "不能超过 80 字" }]}
                  >
                    <Input placeholder="作品名称" maxLength={80} />
                  </Form.Item>
                </Col>
                <Col flex="auto">
                  <Form.Item
                    name={[field.name, "url"]}
                    noStyle
                    rules={[
                      { required: true, message: "请输入作品 URL" },
                      { type: "url", message: "URL 格式不正确" },
                      { max: 512, message: "不能超过 512 字符" },
                    ]}
                  >
                    <Input placeholder="https://..." maxLength={512} />
                  </Form.Item>
                </Col>
                <Col>
                  <Button type="text" danger onClick={() => remove(field.name)}>
                    删除
                  </Button>
                </Col>
              </Row>
            ))}
            <Space>
              <Button icon={<PlusOutlined />} onClick={() => add({ name: "", url: "" })}>
                添加一条作品链接
              </Button>
              <Button type="primary" icon={<SaveOutlined />} onClick={() => void save()}>
                保存作品链接
              </Button>
            </Space>
          </>
        )}
      </Form.List>
    </Form>
  );
}
