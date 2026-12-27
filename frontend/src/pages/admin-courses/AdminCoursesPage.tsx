import { useCallback, useEffect, useMemo, useState } from "react";
import {
  App,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { DownloadOutlined, PlusOutlined } from "@ant-design/icons";
import {
  COURSE_FORM_LABELS,
  COURSE_STATUS_LABELS,
  TRAINING_STAGE_LABELS,
  changeCourseStatus,
  createCategory,
  createCourse,
  deleteCategory,
  deleteCourse,
  fetchAdminCourses,
  fetchCourseCategories,
  fetchInterestStats,
  interestStatsExportUrl,
  updateCategory,
  updateCourse,
} from "../../api/course";
import type {
  AdminCourseItem,
  CourseCategory,
  CourseForm,
  CoursePayload,
  CourseStatus,
  InterestStats,
  TrainingStage,
} from "../../api/course";
import { SimpleChart } from "../../components/charts/SimpleChart";

const { Text, Paragraph } = Typography;

const STATUS_COLORS: Record<CourseStatus, string> = {
  DRAFT: "default",
  PUBLISHED: "green",
  OFFLINE: "orange",
};

const FORM_OPTIONS: Array<{ value: CourseForm; label: string }> = [
  { value: "ONLINE_RESOURCE", label: "线上资源" },
  { value: "OFFLINE", label: "线下" },
  { value: "LIVE", label: "直播" },
];

const GRADE_OPTIONS = (Object.keys(TRAINING_STAGE_LABELS) as TrainingStage[]).map((value) => ({
  value,
  label: TRAINING_STAGE_LABELS[value],
}));

/** 课程表单（F13-01）：标题/分类/讲师/封面/简介/资源/定向/限额 */
interface CourseFormValues {
  title: string;
  categoryId: string;
  instructor?: string;
  coverUrl?: string;
  summary: string;
  form: CourseForm;
  resourceType: "EXTERNAL_LINK" | "ATTACHMENT";
  resourceLink: string;
  resourceName?: string;
  targetAll: boolean;
  targetColleges?: string[];
  targetMajors?: string[];
  targetGrades?: TrainingStage[];
  capacity?: number | null;
  deadline?: string | null;
}

function buildPayload(values: CourseFormValues): CoursePayload {
  const form: CourseForm = values.form;
  return {
    title: values.title,
    categoryId: values.categoryId,
    coverUrl: values.coverUrl || null,
    instructor: values.instructor || null,
    summary: values.summary,
    form,
    resourceType: values.resourceType,
    resourceLink: values.resourceLink,
    resourceName: values.resourceName || null,
    targetAll: values.targetAll,
    targetColleges: values.targetColleges ?? [],
    targetMajors: values.targetMajors ?? [],
    targetGrades: values.targetGrades ?? [],
    capacity: form === "ONLINE_RESOURCE" ? null : (values.capacity ?? null),
    deadline:
      form === "ONLINE_RESOURCE" || !values.deadline
        ? null
        : new Date(values.deadline).toISOString(),
  };
}

function targetText(course: AdminCourseItem): string {
  if (course.targetAll) return "全体学生";
  const parts: string[] = [];
  if (course.targetColleges.length) parts.push(`学院：${course.targetColleges.join("、")}`);
  if (course.targetMajors.length) parts.push(`专业：${course.targetMajors.join("、")}`);
  if (course.targetGrades.length)
    parts.push(`年级：${course.targetGrades.map((g) => TRAINING_STAGE_LABELS[g]).join("、")}`);
  return parts.join("；") || "定向（未选择范围）";
}

/** P49 课程管理（就业办，F13-01/F13-02/F13-04）：课程列表 / 分类字典 / 兴趣统计 三个页签 */
export function AdminCoursesPage() {
  const { message } = App.useApp();

  // 课程列表
  const [courses, setCourses] = useState<AdminCourseItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string | undefined>();
  const [formFilter, setFormFilter] = useState<string | undefined>();
  const [categoryFilter, setCategoryFilter] = useState<string | undefined>();
  const [keyword, setKeyword] = useState("");
  const [detail, setDetail] = useState<AdminCourseItem | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  // 课程表单弹窗（新增/编辑共用）
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AdminCourseItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<CourseFormValues>();
  const [targetAll, setTargetAll] = useState(true);
  const [watchForm, setWatchForm] = useState<CourseForm>("ONLINE_RESOURCE");
  const [watchResourceType, setWatchResourceType] = useState<"EXTERNAL_LINK" | "ATTACHMENT">(
    "EXTERNAL_LINK",
  );

  // 分类字典
  const [categories, setCategories] = useState<CourseCategory[]>([]);
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<CourseCategory | null>(null);
  const [categoryForm] = Form.useForm<{ name: string; description?: string }>();
  const [categorySaving, setCategorySaving] = useState(false);

  // 兴趣统计
  const [stats, setStats] = useState<InterestStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statCollege, setStatCollege] = useState<string | undefined>();
  const [statMajor, setStatMajor] = useState<string | undefined>();
  const [statGrade, setStatGrade] = useState<string | undefined>();

  const loadCategories = useCallback(async () => {
    try {
      const result = await fetchCourseCategories();
      setCategories(result.items);
    } catch {
      // 拦截器提示
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchAdminCourses({
        status: statusFilter,
        form: formFilter,
        categoryId: categoryFilter,
        keyword: keyword || undefined,
      });
      setCourses(result.items);
    } catch {
      // 拦截器提示
    } finally {
      setLoading(false);
    }
  }, [statusFilter, formFilter, categoryFilter, keyword]);

  const loadStats = useCallback(async () => {
    setStatsLoading(true);
    try {
      setStats(await fetchInterestStats({ college: statCollege, major: statMajor, grade: statGrade }));
    } catch {
      // 拦截器提示
    } finally {
      setStatsLoading(false);
    }
  }, [statCollege, statMajor, statGrade]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);
  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const openCreate = () => {
    setEditing(null);
    setTargetAll(true);
    setWatchForm("ONLINE_RESOURCE");
    form.resetFields();
    form.setFieldsValue({
      targetAll: true,
      form: "ONLINE_RESOURCE",
      resourceType: "EXTERNAL_LINK",
      summary: "",
      title: "",
      categoryId: categories[0]?.id,
      resourceLink: "",
    });
    setWatchResourceType("EXTERNAL_LINK");
    setFormOpen(true);
  };

  const openEdit = (course: AdminCourseItem) => {
    setEditing(course);
    setTargetAll(course.targetAll);
    setWatchForm(course.form);
    setWatchResourceType(course.resourceType);
    form.setFieldsValue({
      title: course.title,
      categoryId: course.categoryId,
      instructor: course.instructor ?? undefined,
      coverUrl: course.coverUrl ?? undefined,
      summary: course.summary,
      form: course.form,
      resourceType: course.resourceType,
      resourceLink: course.resourceLink ?? "",
      resourceName: course.resourceName ?? undefined,
      targetAll: course.targetAll,
      targetColleges: course.targetColleges,
      targetMajors: course.targetMajors,
      targetGrades: course.targetGrades,
      capacity: course.capacity ?? undefined,
      deadline: course.deadline ? course.deadline.slice(0, 10) : undefined,
    });
    setFormOpen(true);
  };

  const handleSave = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      const payload = buildPayload(values);
      if (editing) {
        await updateCourse(editing.id, payload);
        message.success("课程已保存");
      } else {
        await createCourse(payload);
        message.success("课程已创建（草稿），可上架发布");
      }
      setFormOpen(false);
      void load();
    } catch {
      // 校验失败或拦截器提示
    } finally {
      setSaving(false);
    }
  };

  const handleStatus = async (course: AdminCourseItem, action: "PUBLISH" | "OFFLINE") => {
    try {
      await changeCourseStatus(course.id, action);
      message.success(action === "PUBLISH" ? "已上架发布" : "已下架（留痕）");
      void load();
    } catch {
      // 拦截器提示
    }
  };

  const handleDelete = async (course: AdminCourseItem) => {
    try {
      await deleteCourse(course.id);
      message.success("课程已删除");
      void load();
    } catch {
      // 拦截器提示
    }
  };

  const handleCategorySave = async () => {
    try {
      const values = await categoryForm.validateFields();
      setCategorySaving(true);
      if (editingCategory) {
        await updateCategory(editingCategory.id, values);
        message.success("分类已保存");
      } else {
        await createCategory(values);
        message.success("分类已新增");
      }
      setCategoryModalOpen(false);
      void loadCategories();
    } catch {
      // 校验失败或拦截器提示
    } finally {
      setCategorySaving(false);
    }
  };

  const courseColumns: ColumnsType<AdminCourseItem> = [
    { title: "标题", dataIndex: "title", width: 220, ellipsis: true },
    {
      title: "类型",
      dataIndex: "categoryName",
      width: 110,
      render: (name: string, course) => (
        <Tag color={course.categoryEnabled ? "blue" : "default"}>{name}</Tag>
      ),
    },
    { title: "讲师", dataIndex: "instructor", width: 100, render: (v) => v ?? "-" },
    {
      title: "形式",
      dataIndex: "form",
      width: 90,
      render: (form: CourseForm) => COURSE_FORM_LABELS[form],
    },
    {
      title: "定向范围",
      key: "target",
      width: 200,
      ellipsis: true,
      render: (_, course) => <Text type="secondary">{targetText(course)}</Text>,
    },
    {
      title: "浏览/收藏/报名",
      key: "counters",
      width: 130,
      render: (_, course) => (
        <Text>
          {course.counters.view} / {course.counters.favorite} / {course.counters.enroll}
        </Text>
      ),
    },
    {
      title: "状态",
      dataIndex: "status",
      width: 90,
      render: (status: CourseStatus) => (
        <Tag color={STATUS_COLORS[status]}>{COURSE_STATUS_LABELS[status]}</Tag>
      ),
    },
    {
      title: "时间",
      dataIndex: "createdAt",
      width: 110,
      render: (v: string) => new Date(v).toLocaleDateString(),
    },
    {
      title: "操作",
      key: "actions",
      width: 220,
      render: (_, course) => (
        <Space size="small">
          <Button
            type="link"
            size="small"
            onClick={() => {
              setDetail(course);
              setDetailOpen(true);
            }}
          >
            详情
          </Button>
          <Button type="link" size="small" onClick={() => openEdit(course)}>
            编辑
          </Button>
          {course.status !== "PUBLISHED" ? (
            <Button type="link" size="small" onClick={() => handleStatus(course, "PUBLISH")}>
              上架
            </Button>
          ) : (
            <Popconfirm
              title="确认下架该课程？"
              onConfirm={() => handleStatus(course, "OFFLINE")}
            >
              <Button type="link" size="small">
                下架
              </Button>
            </Popconfirm>
          )}
          <Popconfirm title="删除后不可恢复，确认删除？" onConfirm={() => handleDelete(course)}>
            <Button type="link" size="small" danger>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const categoryColumns: ColumnsType<CourseCategory> = [
    { title: "分类名称", dataIndex: "name", width: 160 },
    { title: "说明", dataIndex: "description", ellipsis: true, render: (v) => v ?? "-" },
    {
      title: "关联课程数",
      dataIndex: "courseCount",
      width: 110,
      render: (v?: number) => v ?? 0,
    },
    {
      title: "状态",
      dataIndex: "enabled",
      width: 90,
      render: (enabled: boolean) => (
        <Tag color={enabled ? "green" : "default"}>{enabled ? "启用" : "停用"}</Tag>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 200,
      render: (_, category) => (
        <Space size="small">
          <Button
            type="link"
            size="small"
            onClick={() => {
              setEditingCategory(category);
              categoryForm.setFieldsValue({ name: category.name, description: category.description ?? "" });
              setCategoryModalOpen(true);
            }}
          >
            编辑
          </Button>
          <Button
            type="link"
            size="small"
            onClick={async () => {
              try {
                await updateCategory(category.id, { enabled: !category.enabled });
                message.success(category.enabled ? "已停用" : "已启用");
                void loadCategories();
              } catch {
                // 拦截器提示
              }
            }}
          >
            {category.enabled ? "停用" : "启用"}
          </Button>
          <Popconfirm
            title="确认删除该分类？（仅限无关联课程）"
            onConfirm={async () => {
              try {
                await deleteCategory(category.id);
                message.success("分类已删除");
                void loadCategories();
              } catch {
                // 拦截器提示
              }
            }}
          >
            <Button type="link" size="small" danger>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const heatChart = useMemo(() => {
    if (!stats) return null;
    const heat = [...stats.categoryHeat].sort((a, b) => b.behaviorTotal - a.behaviorTotal);
    return (
      <SimpleChart
        type="bar"
        labels={heat.map((item) => item.categoryName)}
        datasets={[
          { label: "行为埋点（热度）", data: heat.map((item) => item.behaviorTotal) },
          { label: "显式标签（人数）", data: heat.map((item) => item.tagCount) },
        ]}
      />
    );
  }, [stats]);

  const trendChart = useMemo(() => {
    if (!stats) return null;
    return (
      <SimpleChart
        type="line"
        labels={stats.monthlyTrend.map((item) => item.month)}
        datasets={[
          { label: "浏览", data: stats.monthlyTrend.map((item) => item.view) },
          { label: "收藏", data: stats.monthlyTrend.map((item) => item.favorite) },
          { label: "报名", data: stats.monthlyTrend.map((item) => item.enroll) },
          { label: "资源点击", data: stats.monthlyTrend.map((item) => item.resourceClick) },
        ]}
      />
    );
  }, [stats]);

  return (
    <div style={{ padding: 24 }}>
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        课程管理
      </Typography.Title>
      <Tabs
        defaultActiveKey="courses"
        items={[
          {
            key: "courses",
            label: "课程列表",
            children: (
              <>
                <Space style={{ marginBottom: 16 }} wrap>
                  <Select
                    allowClear
                    placeholder="状态"
                    style={{ width: 120 }}
                    value={statusFilter}
                    onChange={setStatusFilter}
                    options={(Object.keys(COURSE_STATUS_LABELS) as CourseStatus[]).map((value) => ({
                      value,
                      label: COURSE_STATUS_LABELS[value],
                    }))}
                  />
                  <Select
                    allowClear
                    placeholder="类型"
                    style={{ width: 140 }}
                    value={categoryFilter}
                    onChange={setCategoryFilter}
                    options={categories.map((category) => ({ value: category.id, label: category.name }))}
                  />
                  <Select
                    allowClear
                    placeholder="形式"
                    style={{ width: 120 }}
                    value={formFilter}
                    onChange={setFormFilter}
                    options={FORM_OPTIONS}
                  />
                  <Input.Search
                    placeholder="标题/讲师/简介关键词"
                    style={{ width: 240 }}
                    onSearch={setKeyword}
                  />
                  <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
                    新增课程
                  </Button>
                </Space>
                <Table
                  rowKey="id"
                  columns={courseColumns}
                  dataSource={courses}
                  loading={loading}
                  pagination={{ pageSize: 10, showTotal: (total) => `共 ${total} 门课程` }}
                  scroll={{ x: 1100 }}
                />
              </>
            ),
          },
          {
            key: "categories",
            label: "分类字典",
            children: (
              <>
                <Button
                  type="primary"
                  icon={<PlusOutlined />}
                  style={{ marginBottom: 16 }}
                  onClick={() => {
                    setEditingCategory(null);
                    categoryForm.resetFields();
                    setCategoryModalOpen(true);
                  }}
                >
                  新增分类
                </Button>
                <Table
                  rowKey="id"
                  columns={categoryColumns}
                  dataSource={categories}
                  pagination={false}
                  loading={!categories.length && loading}
                />
              </>
            ),
          },
          {
            key: "stats",
            label: "兴趣统计",
            children: (
              <>
                <Space style={{ marginBottom: 16 }} wrap>
                  <Input
                    placeholder="学院筛选"
                    style={{ width: 160 }}
                    value={statCollege}
                    onChange={(e) => setStatCollege(e.target.value || undefined)}
                    allowClear
                  />
                  <Input
                    placeholder="专业筛选"
                    style={{ width: 160 }}
                    value={statMajor}
                    onChange={(e) => setStatMajor(e.target.value || undefined)}
                    allowClear
                  />
                  <Select
                    allowClear
                    placeholder="年级筛选"
                    style={{ width: 140 }}
                    value={statGrade}
                    onChange={setStatGrade}
                    options={GRADE_OPTIONS}
                  />
                  <Button
                    icon={<DownloadOutlined />}
                    onClick={() => {
                      window.open(interestStatsExportUrl({ college: statCollege, major: statMajor, grade: statGrade }), "_blank");
                    }}
                  >
                    导出 Excel
                  </Button>
                  <Text type="secondary">覆盖学生数：{stats?.studentCount ?? "-"}</Text>
                </Space>
                {statsLoading || !stats ? (
                  <Empty description="加载中" />
                ) : (
                  <>
                    <Card title="课程类型热度排名（行为埋点 + 显式标签双口径）" style={{ marginBottom: 16 }}>
                      {heatChart}
                      <Paragraph type="secondary" style={{ marginBottom: 0 }}>
                        行为埋点 = 浏览 + 收藏 + 报名 + 资源点击次数合计；显式标签 = 学生兴趣标签选择人数（两口径分别标注）。
                      </Paragraph>
                    </Card>
                    <Card title="行为趋势（按月）" style={{ marginBottom: 16 }}>
                      {trendChart}
                    </Card>
                    <Card title="年级 × 课程类型交叉简表（行为埋点）" style={{ marginBottom: 16 }}>
                      <Table
                        rowKey="grade"
                        size="small"
                        pagination={false}
                        dataSource={stats.gradeCross.filter((row) => row.total > 0)}
                        columns={[
                          { title: "年级", dataIndex: "grade", render: (g: TrainingStage) => TRAINING_STAGE_LABELS[g] },
                          ...stats.categoryHeat.map((category) => ({
                            title: category.categoryName,
                            key: category.categoryId,
                            render: (_: unknown, row: { byCategory: Record<string, number> }) =>
                              row.byCategory[category.categoryId] ?? 0,
                          })),
                          { title: "合计", dataIndex: "total" },
                        ]}
                      />
                    </Card>
                    <Card title="定向课程触达率（目标人群浏览占比）">
                      {stats.reachRates.length ? (
                        <Table
                          rowKey="courseId"
                          size="small"
                          pagination={false}
                          dataSource={stats.reachRates}
                          columns={[
                            { title: "课程", dataIndex: "title" },
                            { title: "目标人群数", dataIndex: "targetSize", width: 120 },
                            { title: "浏览人数", dataIndex: "viewers", width: 110 },
                            {
                              title: "触达率",
                              dataIndex: "rate",
                              width: 110,
                              render: (rate: number, row) =>
                                row.targetSize ? `${Math.round(rate * 100)}%` : "-",
                            },
                          ]}
                        />
                      ) : (
                        <Empty description="暂无定向课程" />
                      )}
                    </Card>
                  </>
                )}
              </>
            ),
          },
        ]}
      />

      {/* 课程详情抽屉 */}
      <Drawer
        open={detailOpen}
        title={detail?.title}
        width={520}
        onClose={() => setDetailOpen(false)}
      >
        {detail && (
          <Descriptions column={1} size="small" bordered>
            <Descriptions.Item label="类型">{detail.categoryName}</Descriptions.Item>
            <Descriptions.Item label="形式">{COURSE_FORM_LABELS[detail.form]}</Descriptions.Item>
            <Descriptions.Item label="讲师">{detail.instructor ?? "-"}</Descriptions.Item>
            <Descriptions.Item label="资源">
              {detail.resourceType === "ATTACHMENT"
                ? `附件：${detail.resourceName ?? detail.resourceLink}`
                : `外链：${detail.resourceLink}`}
            </Descriptions.Item>
            <Descriptions.Item label="定向范围">{targetText(detail)}</Descriptions.Item>
            {detail.capacity != null && (
              <Descriptions.Item label="报名配置">
                名额 {detail.capacity}
                {detail.deadline ? `；截止 ${new Date(detail.deadline).toLocaleDateString()}` : ""}
              </Descriptions.Item>
            )}
            <Descriptions.Item label="状态">
              <Tag color={STATUS_COLORS[detail.status]}>{COURSE_STATUS_LABELS[detail.status]}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="互动计数">
              浏览 {detail.counters.view} / 收藏 {detail.counters.favorite} / 报名 {detail.counters.enroll} / 资源点击 {detail.counters.resourceClick}
            </Descriptions.Item>
            <Descriptions.Item label="最近操作">
              {detail.lastOperatedByName
                ? `${detail.lastOperatedByName}（${detail.lastOperatedAt ? new Date(detail.lastOperatedAt).toLocaleString() : "-"}）`
                : `${detail.createdByName} 创建`}
            </Descriptions.Item>
            <Descriptions.Item label="简介">{detail.summary}</Descriptions.Item>
          </Descriptions>
        )}
      </Drawer>

      {/* 新增/编辑课程弹窗 */}
      <Modal
        open={formOpen}
        title={editing ? "编辑课程" : "新增课程"}
        width={680}
        onCancel={() => setFormOpen(false)}
        onOk={handleSave}
        confirmLoading={saving}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="title"
            label="课程标题"
            rules={[{ required: true, min: 2, max: 200 }]}
          >
            <Input placeholder="如：简历与面试技巧" />
          </Form.Item>
          <Space size="large" wrap>
            <Form.Item name="categoryId" label="课程类型（分类字典）" rules={[{ required: true }]}>
              <Select
                style={{ width: 180 }}
                options={categories.filter((c) => c.enabled).map((c) => ({ value: c.id, label: c.name }))}
              />
            </Form.Item>
            <Form.Item name="instructor" label="讲师">
              <Input style={{ width: 160 }} placeholder="选填" />
            </Form.Item>
            <Form.Item name="coverUrl" label="封面 URL">
              <Input style={{ width: 220 }} placeholder="选填" />
            </Form.Item>
          </Space>
          <Form.Item name="summary" label="课程简介" rules={[{ required: true, min: 2, max: 2000 }]}>
            <Input.TextArea rows={3} />
          </Form.Item>
          <Space size="large" wrap>
            <Form.Item name="form" label="课程形式" rules={[{ required: true }]}>
              <Select
                style={{ width: 140 }}
                options={FORM_OPTIONS}
                onChange={(value: CourseForm) => setWatchForm(value)}
              />
            </Form.Item>
            <Form.Item name="resourceType" label="资源形式" rules={[{ required: true }]}>
              <Select
                style={{ width: 140 }}
                options={[
                  { value: "EXTERNAL_LINK", label: "外链" },
                  { value: "ATTACHMENT", label: "站内附件" },
                ]}
                onChange={(value: "EXTERNAL_LINK" | "ATTACHMENT") => setWatchResourceType(value)}
              />
            </Form.Item>
            <Form.Item
              name="resourceLink"
              label={watchResourceType === "ATTACHMENT" ? "附件对象键" : "资源链接"}
              rules={[{ required: true }]}
            >
              <Input style={{ width: 280 }} placeholder="外链 URL 或附件对象键" />
            </Form.Item>
            <Form.Item name="resourceName" label="附件展示名">
              <Input style={{ width: 160 }} placeholder="附件形式选填" />
            </Form.Item>
          </Space>
          <Form.Item name="targetAll" label="定向范围">
            <Checkbox
              checked={targetAll}
              onChange={(e) => {
                setTargetAll(e.target.checked);
                form.setFieldsValue({ targetAll: e.target.checked });
              }}
            >
              全体学生可见
            </Checkbox>
          </Form.Item>
          {!targetAll && (
            <Space size="large" wrap>
              <Form.Item name="targetColleges" label="定向学院">
                <Select mode="tags" style={{ width: 220 }} placeholder="输入学院名（回车确认）" open={false} />
              </Form.Item>
              <Form.Item name="targetMajors" label="定向专业">
                <Select mode="tags" style={{ width: 220 }} placeholder="输入专业名（回车确认）" open={false} />
              </Form.Item>
              <Form.Item name="targetGrades" label="定向年级">
                <Select mode="multiple" style={{ width: 220 }} options={GRADE_OPTIONS} placeholder="选择培养阶段" />
              </Form.Item>
            </Space>
          )}
          {watchForm !== "ONLINE_RESOURCE" && (
            <Space size="large" wrap>
              <Form.Item name="capacity" label="报名名额上限">
                <Select
                  style={{ width: 120 }}
                  allowClear
                  placeholder="不限"
                  options={[10, 20, 30, 50, 100, 200].map((n) => ({ value: n, label: `${n} 人` }))}
                />
              </Form.Item>
              <Form.Item name="deadline" label="报名截止日期">
                <Input type="date" style={{ width: 180 }} />
              </Form.Item>
            </Space>
          )}
        </Form>
      </Modal>

      {/* 分类弹窗 */}
      <Modal
        open={categoryModalOpen}
        title={editingCategory ? "编辑分类" : "新增分类"}
        onCancel={() => setCategoryModalOpen(false)}
        onOk={handleCategorySave}
        confirmLoading={categorySaving}
        destroyOnClose
      >
        <Form form={categoryForm} layout="vertical">
          <Form.Item name="name" label="分类名称" rules={[{ required: true, min: 2, max: 60 }]}>
            <Input placeholder="如：求职技巧 / 简历面试 / 行业认知 / 技能提升 / 心理调适" />
          </Form.Item>
          <Form.Item name="description" label="说明">
            <Input.TextArea rows={2} placeholder="选填" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
