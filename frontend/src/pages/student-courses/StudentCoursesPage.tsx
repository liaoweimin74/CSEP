import { useCallback, useEffect, useState } from "react";
import {
  App,
  Button,
  Card,
  Empty,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  Tabs,
  Tag,
  Typography,
} from "antd";
import {
  CloseOutlined,
  DownloadOutlined,
  LinkOutlined,
  PlusOutlined,
  StarFilled,
  StarOutlined,
} from "@ant-design/icons";
import {
  COURSE_FORM_LABELS,
  cancelEnrollCourse,
  enrollCourse,
  favoriteCourse,
  fetchInterestTags,
  fetchStudentCategories,
  fetchStudentCourses,
  recordResourceClick,
  unfavoriteCourse,
  updateInterestTags,
} from "../../api/course";
import type { CourseCard, CourseCategory, CourseForm } from "../../api/course";

const { Text, Paragraph } = Typography;

/**
 * P18 课程中心（学生，F13-03）：
 * - 兴趣标签区（显式多选/调整，用于课程推荐与兴趣统计）；
 * - 筛选栏（课程类型/课程形式/关键词）+ 我的课程页签（已收藏/已报名，可取消报名）；
 * - 课程卡片网格：推荐置顶（为你推荐）、报名信息（剩余名额/截止时间）、收藏/报名/去学习。
 */
export function StudentCoursesPage() {
  const { message } = App.useApp();

  const [courses, setCourses] = useState<CourseCard[]>([]);
  const [loading, setLoading] = useState(false);
  const [categories, setCategories] = useState<CourseCategory[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<string | undefined>();
  const [formFilter, setFormFilter] = useState<CourseForm | undefined>();
  const [keyword, setKeyword] = useState("");
  const [tab, setTab] = useState<"all" | "FAVORITED" | "ENROLLED">("all");

  // 兴趣标签
  const [myTags, setMyTags] = useState<string[]>([]);
  const [tagOptions, setTagOptions] = useState<string[]>([]);
  const [tagModalOpen, setTagModalOpen] = useState(false);
  const [pendingTags, setPendingTags] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchStudentCourses({
        categoryId: categoryFilter,
        form: formFilter,
        keyword: keyword || undefined,
        tab: tab === "all" ? undefined : tab,
      });
      setCourses(result.items);
    } catch {
      // 拦截器提示
    } finally {
      setLoading(false);
    }
  }, [categoryFilter, formFilter, keyword, tab]);

  const loadMeta = useCallback(async () => {
    try {
      const [categoryResult, tagResult] = await Promise.all([
        fetchStudentCategories(),
        fetchInterestTags(),
      ]);
      setCategories(categoryResult.items.filter((category) => category.enabled));
      setMyTags(tagResult.tags);
      setTagOptions([
        ...new Set([...categoryResult.items.map((category) => category.name), ...tagResult.tags]),
      ]);
    } catch {
      // 拦截器提示
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const toggleFavorite = async (course: CourseCard) => {
    try {
      if (course.favorited) {
        await unfavoriteCourse(course.id);
        message.success("已取消收藏");
      } else {
        await favoriteCourse(course.id);
        message.success("已收藏（计入兴趣统计）");
      }
      void load();
    } catch {
      // 拦截器提示
    }
  };

  const toggleEnroll = async (course: CourseCard) => {
    try {
      if (course.enrolled) {
        await cancelEnrollCourse(course.id);
        message.success("已取消报名，名额已释放");
        void load();
        return;
      }
      await enrollCourse(course.id);
      message.success("报名成功");
      void load();
    } catch {
      // 拦截器提示（报满/截止等提示由拦截器展示）
    }
  };

  const goStudy = async (course: CourseCard) => {
    try {
      await recordResourceClick(course.id);
    } catch {
      // 埋点失败不影响跳转
    }
    window.open(course.resourceLink ?? "", "_blank", "noopener");
  };

  const saveTags = async () => {
    try {
      const result = await updateInterestTags(pendingTags);
      setMyTags(result.tags);
      setTagOptions((prev) => [...new Set([...prev, ...result.tags])]);
      setTagModalOpen(false);
      message.success("兴趣标签已更新（用于课程推荐与兴趣统计）");
    } catch {
      // 拦截器提示
    }
  };

  const renderCard = (course: CourseCard) => {
    const enrollable = course.enrollment;
    return (
      <Card
        key={course.id}
        size="small"
        style={{ width: 300 }}
        cover={
          <div
            style={{
              height: 110,
              background: course.coverUrl
                ? `url(${course.coverUrl}) center/cover`
                : "linear-gradient(135deg, #0369a1 0%, #0891b2 100%)",
              display: "flex",
              alignItems: "flex-end",
              padding: 10,
            }}
          >
            {course.recommended && (
              <Tag color="gold" style={{ marginBottom: 0 }}>
                为你推荐
              </Tag>
            )}
          </div>
        }
        actions={[
          <Button
            key="favorite"
            type="text"
            size="small"
            icon={course.favorited ? <StarFilled style={{ color: "#faad14" }} /> : <StarOutlined />}
            onClick={() => toggleFavorite(course)}
          >
            {course.favorited ? "已收藏" : "收藏"}
          </Button>,
          ...(enrollable?.isEnrollableCourse
            ? [
                <Button
                  key="enroll"
                  type="text"
                  size="small"
                  disabled={!course.enrolled && !enrollable.canEnroll}
                  onClick={() => toggleEnroll(course)}
                >
                  {course.enrolled
                    ? "取消报名"
                    : enrollable.canEnroll
                      ? "报名"
                      : (enrollable.reason ?? "不可报名")}
                </Button>,
              ]
            : []),
          <Button
            key="study"
            type="text"
            size="small"
            onClick={() => goStudy(course)}
            icon={course.resourceType === "ATTACHMENT" ? <DownloadOutlined /> : <LinkOutlined />}
          >
            {enrollable?.isEnrollableCourse ? "学习" : "去学习"}
          </Button>,
        ]}
      >
        <Card.Meta
          title={
            <Space size="small" wrap>
              <span>{course.title}</span>
            </Space>
          }
          description={
            <>
              <Space size="small" wrap style={{ marginBottom: 6 }}>
                <Tag color="blue">{course.categoryName}</Tag>
                <Tag>{COURSE_FORM_LABELS[course.form]}</Tag>
                {course.instructor && <Text type="secondary">{course.instructor}</Text>}
              </Space>
              <Paragraph
                type="secondary"
                ellipsis={{ rows: 2 }}
                style={{ marginBottom: 6 }}
              >
                {course.summary}
              </Paragraph>
              {enrollable?.isEnrollableCourse && (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {course.capacity != null
                    ? `剩余名额：${course.remainingSeats ?? 0}/${course.capacity}`
                    : ""}
                  {course.deadline
                    ? `；报名截止：${new Date(course.deadline).toLocaleDateString()}`
                    : ""}
                </Text>
              )}
            </>
          }
        />
      </Card>
    );
  };

  return (
    <div style={{ padding: 24 }}>
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        课程中心
      </Typography.Title>

      {/* 兴趣标签区 */}
      <Card size="small" style={{ marginBottom: 16 }}>
        <Space wrap>
          <Text strong>我的兴趣标签：</Text>
          {myTags.length ? (
            myTags.map((tag) => (
              <Tag
                key={tag}
                closable
                closeIcon={<CloseOutlined />}
                onClose={async (e) => {
                  e.preventDefault();
                  const next = myTags.filter((item) => item !== tag);
                  setMyTags(next);
                  try {
                    await updateInterestTags(next);
                    message.success("已移除标签");
                  } catch {
                    // 拦截器提示
                  }
                }}
                color="blue"
              >
                {tag}
              </Tag>
            ))
          ) : (
            <Text type="secondary">尚未选择</Text>
          )}
          <Button
            size="small"
            icon={<PlusOutlined />}
            onClick={() => {
              setPendingTags(myTags);
              setTagModalOpen(true);
            }}
          >
            添加标签
          </Button>
          <Text type="secondary" style={{ fontSize: 12 }}>
            兴趣标签用于课程推荐与兴趣统计，可随时调整
          </Text>
        </Space>
      </Card>

      {/* 筛选栏 + 页签 */}
      <Space style={{ marginBottom: 16 }} wrap>
        <Select
          allowClear
          placeholder="课程类型"
          style={{ width: 150 }}
          value={categoryFilter}
          onChange={setCategoryFilter}
          options={categories.map((category) => ({ value: category.id, label: category.name }))}
        />
        <Select
          allowClear
          placeholder="课程形式"
          style={{ width: 130 }}
          value={formFilter}
          onChange={setFormFilter}
          options={(Object.keys(COURSE_FORM_LABELS) as CourseForm[]).map((value) => ({
            value,
            label: COURSE_FORM_LABELS[value],
          }))}
        />
        <Input.Search
          placeholder="搜索课程/讲师"
          style={{ width: 220 }}
          onSearch={setKeyword}
        />
      </Space>

      <Tabs
        activeKey={tab}
        onChange={(key) => setTab(key as typeof tab)}
        items={[
          { key: "all", label: "全部课程" },
          { key: "FAVORITED", label: "已收藏" },
          { key: "ENROLLED", label: "已报名" },
        ]}
      />

      {loading ? (
        <div style={{ textAlign: "center", padding: 40 }}>
          <Spin />
        </div>
      ) : courses.length ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }}>{courses.map(renderCard)}</div>
      ) : (
        <Empty description="暂无课程" />
      )}

      {/* 兴趣标签编辑弹窗 */}
      <Modal
        open={tagModalOpen}
        title="调整兴趣标签"
        onCancel={() => setTagModalOpen(false)}
        onOk={saveTags}
        okText="保存"
      >
        <Space direction="vertical" style={{ width: "100%" }}>
          <Text type="secondary">从课程类型字典中选择感兴趣的方向（可多选）：</Text>
          <Select
            mode="multiple"
            style={{ width: "100%" }}
            placeholder="选择感兴趣的课程类型"
            value={pendingTags}
            onChange={setPendingTags}
            options={tagOptions.map((name) => ({ value: name, label: name }))}
          />
          <Text type="secondary">用于课程推荐与兴趣统计（与浏览/收藏/报名行为埋点分别标注）</Text>
        </Space>
      </Modal>
    </div>
  );
}
