import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  List,
  Row,
  Space,
  Spin,
  Tag,
  Typography,
} from "antd";
import {
  BarChartOutlined,
  CompassOutlined,
  FileTextOutlined,
  PlaySquareOutlined,
  ReadOutlined,
  RightOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import {
  CAREER_STAGE_LABELS,
  fetchCareerCenter,
  fetchCareerRecommendations,
} from "../../api/careerCenter";
import type { CareerCenterOverview, CareerCourseCard, CareerStage } from "../../api/careerCenter";
import { COURSE_FORM_LABELS } from "../../api/course";

const { Text, Paragraph, Title } = Typography;

/** 培养阶段标签配色（认知期探索 / 准备期补齐 / 冲刺期求职） */
const STAGE_TAG_COLORS: Record<CareerStage, string> = {
  COGNITION: "blue",
  PREPARE: "gold",
  SPRINT: "red",
};

/**
 * P17 就业指导中心（F12-01/F12-02，对应原型 #student-early 就业早知道）：
 * - 年级感知头部（认知期/准备期/冲刺期差异化）+ 本阶段重点；
 * - 指导文章 / 资料清单（规则模板，按阶段差异化）；
 * - 已发布趋势报告入口（F11/F12-03，详情在 P17b）；
 * - F12-02 课程/资料推荐：按专业/学院/年级/兴趣标签规则排序，附推荐理由。
 */
export function StudentCareerCenterPage() {
  const navigate = useNavigate();
  const [overview, setOverview] = useState<CareerCenterOverview | null>(null);
  const [recommendations, setRecommendations] = useState<CareerCourseCard[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [centerResult, recommendResult] = await Promise.all([
        fetchCareerCenter(),
        fetchCareerRecommendations(6),
      ]);
      setOverview(centerResult);
      // 聚合接口与推荐接口同源同规则；以推荐接口结果为准（limit 可调）
      setRecommendations(recommendResult.items);
    } catch {
      // 拦截器提示
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading || !overview) {
    return (
      <div style={{ padding: 24, textAlign: "center" }}>
        <Spin />
      </div>
    );
  }

  const { stage, student, guidance, trendReports } = overview;
  const preSprint = stage.key !== "SPRINT";

  const renderCourseCard = (course: CareerCourseCard) => (
    <Card
      key={course.id}
      size="small"
      style={{ width: 300 }}
      title={
        <Space size="small" wrap>
          <span>{course.title}</span>
          {course.recommended && <Tag color="gold">定向命中</Tag>}
        </Space>
      }
    >
      <Space size="small" wrap style={{ marginBottom: 8 }}>
        <Tag color="blue">{course.categoryName}</Tag>
        <Tag>{COURSE_FORM_LABELS[course.form]}</Tag>
        {course.instructor && <Text type="secondary">{course.instructor}</Text>}
        <Tag color="cyan">推荐分 {course.score}</Tag>
      </Space>
      <Paragraph type="secondary" ellipsis={{ rows: 2 }} style={{ marginBottom: 8 }}>
        {course.summary}
      </Paragraph>
      <Space size={[4, 4]} wrap style={{ marginBottom: 8 }}>
        {course.reasons.map((reason) => (
          <Tag key={reason} style={{ fontSize: 12 }}>
            {reason}
          </Tag>
        ))}
      </Space>
      <Button
        type="link"
        size="small"
        style={{ paddingInline: 0 }}
        onClick={() => navigate("/student/courses")}
      >
        去课程中心查看 <RightOutlined />
      </Button>
    </Card>
  );

  return (
    <div style={{ padding: 24 }}>
      {/* 年级感知头部 */}
      <Row justify="space-between" align="middle" style={{ marginBottom: 8 }}>
        <Col>
          <Title level={3} style={{ marginTop: 0, marginBottom: 4 }}>
            就业指导中心
          </Title>
          <Text type="secondary">就业早知道 · 分年级就业指导：尽早了解趋势、明确方向、针对性补齐能力</Text>
        </Col>
        <Col>
          <Space size="small" wrap>
            <Tag color={STAGE_TAG_COLORS[stage.key]}>{stage.label}</Tag>
            <Text type="secondary">
              {student.major}
              {student.college ? ` · ${student.college}` : ""}
              {student.expectedJobDirection ? ` · 方向：${student.expectedJobDirection}` : ""}
            </Text>
          </Space>
        </Col>
      </Row>
      <Paragraph type="secondary" style={{ marginBottom: 12 }}>
        {stage.description}
      </Paragraph>

      {/* 匹配开关提示（F12-04 口径：进入毕业学年自动开启，可提前开启） */}
      {preSprint && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="进入毕业学年（大四/研三）时，求职匹配将自动开启并提醒你完善资料；现在可以先专注方向探索与能力补齐。"
        />
      )}

      {/* 本阶段重点 */}
      <Card size="small" title={<><CompassOutlined /> 本阶段重点</>} style={{ marginBottom: 16 }}>
        <List
          size="small"
          dataSource={guidance.focus}
          renderItem={(item) => (
            <List.Item style={{ paddingBlock: 4 }}>
              <Space size="small">
                <Text style={{ color: "#0369a1" }}>•</Text>
                <span>{item}</span>
              </Space>
            </List.Item>
          )}
        />
      </Card>

      {/* 指导文章 + 资料清单 */}
      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col xs={24} lg={12}>
          <Card
            size="small"
            title={<><ReadOutlined /> 指导文章（{stage.label}）</>}
            style={{ height: "100%" }}
          >
            <List
              size="small"
              dataSource={guidance.articles}
              renderItem={(article) => (
                <List.Item style={{ paddingBlock: 8 }}>
                  <List.Item.Meta title={article.title} description={article.summary} />
                </List.Item>
              )}
            />
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card
            size="small"
            title={<><FileTextOutlined /> 资料清单（{stage.label}）</>}
            style={{ height: "100%" }}
          >
            <List
              size="small"
              dataSource={guidance.resources}
              renderItem={(resource) => (
                <List.Item style={{ paddingBlock: 8 }}>
                  <List.Item.Meta title={resource.title} description={resource.description} />
                </List.Item>
              )}
            />
          </Card>
        </Col>
      </Row>

      {/* 课程推荐（F12-02：规则排序 + 推荐理由） */}
      <Card
        size="small"
        title={<><PlaySquareOutlined /> 为你推荐的课程与资料</>}
        extra={
          <Button type="link" size="small" onClick={() => navigate("/student/courses")}>
            进入课程中心 <RightOutlined />
          </Button>
        }
        style={{ marginBottom: 16 }}
      >
        {recommendations.length ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }}>
            {recommendations.map(renderCourseCard)}
          </div>
        ) : (
          <Empty description="暂无推荐课程，去课程中心看看吧" />
        )}
        <Text type="secondary" style={{ fontSize: 12 }}>
          推荐依据：你的专业/学院/培养阶段定向命中、兴趣标签与平台热度（规则排序，无 AI 参与）
        </Text>
      </Card>

      {/* 趋势报告入口（F11/F12-03，详情在 P17b） */}
      <Card
        size="small"
        title={<><BarChartOutlined /> 就业趋势报告（生涯报告）</>}
        extra={
          <Button type="link" size="small" onClick={() => navigate("/student/trend-reports")}>
            查看全部报告 <RightOutlined />
          </Button>
        }
        style={{ marginBottom: 16 }}
      >
        {trendReports.length ? (
          <List
            size="small"
            dataSource={trendReports}
            renderItem={(report) => (
              <List.Item
                style={{ paddingBlock: 8, cursor: "pointer" }}
                onClick={() => navigate("/student/trend-reports")}
              >
                <List.Item.Meta
                  title={report.title}
                  description={
                    <Space size="small" wrap>
                      <Tag>{report.graduationYear} 届</Tag>
                      <Tag color="green">已发布</Tag>
                      <Text type="secondary">v{report.version}</Text>
                      {report.publishedAt && (
                        <Text type="secondary">
                          发布于 {new Date(report.publishedAt).toLocaleDateString()}
                        </Text>
                      )}
                    </Space>
                  }
                />
              </List.Item>
            )}
          />
        ) : (
          <Empty description="暂无已发布的趋势报告" />
        )}
      </Card>

      {/* 快捷入口（冲刺期主推推荐岗位） */}
      <Card size="small" title="快捷入口">
        <Space size="middle" wrap>
          <Button
            type={stage.key === "SPRINT" ? "primary" : "default"}
            icon={<SearchOutlined />}
            onClick={() => navigate("/student/jobs")}
          >
            推荐岗位
          </Button>
          <Button icon={<PlaySquareOutlined />} onClick={() => navigate("/student/courses")}>
            课程中心
          </Button>
          <Button icon={<BarChartOutlined />} onClick={() => navigate("/student/trend-reports")}>
            就业趋势
          </Button>
          <Button icon={<ReadOutlined />} onClick={() => navigate("/student/resume")}>
            简历编辑
          </Button>
        </Space>
        {stage.key === "SPRINT" && (
          <Paragraph type="secondary" style={{ marginBottom: 0, marginTop: 12, fontSize: 12 }}>
            冲刺期提示：保持简历完整度 80 分以上，及时查看推荐岗位并投递；求职匹配开关已进入求职导向。
          </Paragraph>
        )}
      </Card>
      <Text type="secondary" style={{ fontSize: 12 }}>
        当前培养阶段：{CAREER_STAGE_LABELS[stage.key]} · 内容与年级匹配（F12-01）
      </Text>
    </div>
  );
}
