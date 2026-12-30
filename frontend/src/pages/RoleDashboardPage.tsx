import { useEffect, useState } from "react";
import { Button, Card, Col, Descriptions, Empty, Row, Statistic, Tag, Typography } from "antd";
import {
  AuditOutlined,
  CheckCircleOutlined,
  MailOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { useAuthStore } from "../stores/auth";
import { ROLE_HOME, ROLE_LABELS } from "../auth/roles";
import type { Role } from "../auth/roles";
import { api, silentConfig } from "../api/client";
import { useAuthStorePersisted } from "../auth/useAuthStorePersisted";
import type { MatchedJobList } from "../api/match";
import { APPLICATION_STATUS_META } from "../api/application";
import { formatSalary } from "../api/job";
import type { EnterpriseDashboard } from "../api/enterprise";

const { Text, Title } = Typography;

/** 企业工作台 hero 文案（P10 企业版：对齐企业目标，区别于学生版 slogan） */
const ENTERPRISE_HERO = {
  title: "招到合适的人，从这里开始",
  subtitle: "岗位动态、候选人投递、匹配推荐，一屏尽览本企业的人才与机会。",
};

/**
 * 角色工作台（各业务工作台由 T04+ 任务填充）。
 * 挂载时调用 /auth/me 校验 token 并刷新用户信息。
 *
 * T14 接入（P10 学生工作台「为你推荐」）：学生登录后展示匹配度最高的 3 个推荐岗位
 * （GET /match/me/jobs，默认匹配度降序），点击进入岗位详情；无匹配结果时整卡隐藏。
 */
export function RoleDashboardPage({ role }: { role: Role }) {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const hydrated = useAuthStorePersisted();
  const navigate = useNavigate();
  const [recommendations, setRecommendations] = useState<MatchedJobList | null>(null);
  // 企业工作台聚合数据（GET /enterprise/dashboard；失败静默，页面退化为账号信息卡）
  const [companyStats, setCompanyStats] = useState<EnterpriseDashboard | null>(null);

  useEffect(() => {
    if (!hydrated) return;
    api
      .get("/auth/me")
      .then((res) => setUser(res.data))
      .catch(() => undefined); // 401 由拦截器处理（静默续期或跳登录）
  }, [hydrated, setUser]);

  // P10「为你推荐」：仅学生角色拉取 Top 匹配岗位（未生成结果/未授权时静默隐藏）
  useEffect(() => {
    if (!hydrated || role !== "STUDENT") return;
    let cancelled = false;
    api
      .get<MatchedJobList>("/match/me/jobs", { ...silentConfig(), params: { page: 1, pageSize: 3, sort: "MATCH" } })
      .then(({ data }) => {
        if (!cancelled && data.items.length > 0) setRecommendations(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [hydrated, role]);

  // 企业工作台（P10 企业版）：岗位计数 + 投递统计 + 最近投递
  useEffect(() => {
    if (!hydrated || role !== "ENTERPRISE") return;
    let cancelled = false;
    api
      .get<EnterpriseDashboard>("/enterprise/dashboard", silentConfig())
      .then(({ data }) => {
        if (!cancelled) setCompanyStats(data);
      })
      .catch(() => undefined); // 接口失败时静默，保留账号信息卡
    return () => {
      cancelled = true;
    };
  }, [hydrated, role]);

  if (!user) return <Empty description="未登录" />;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Card title={`${ROLE_LABELS[role]}工作台`}>
        <Descriptions column={2} size="small">
          <Descriptions.Item label="姓名">{user.name}</Descriptions.Item>
          <Descriptions.Item label="账号">{user.username}</Descriptions.Item>
          <Descriptions.Item label="角色">
            <Tag color="blue">{ROLE_LABELS[user.role]}</Tag>
          </Descriptions.Item>
          {user.studentNo && (
            <Descriptions.Item label="学号">{user.studentNo}</Descriptions.Item>
          )}
          {user.enterpriseName && (
            <Descriptions.Item label="企业">{user.enterpriseName}</Descriptions.Item>
          )}
        </Descriptions>
        {role !== "ENTERPRISE" && (
          <p style={{ marginTop: 16, color: "#64748b" }}>
            业务功能（简历/岗位/匹配/投递等）由后续 M1 任务逐步开放；当前首页：
            {ROLE_HOME[user.role]}
          </p>
        )}
      </Card>

      {role === "ENTERPRISE" && (
        <>
          {/* 企业向 hero（区别于学生版 slogan） */}
          <Card
            style={{
              background: "linear-gradient(135deg, #e0f2fe 0%, #f8fafc 100%)",
              border: "1px solid #0369a1",
            }}
          >
            <Title level={4} style={{ margin: 0, color: "#0c4a6e" }}>
              {ENTERPRISE_HERO.title}
            </Title>
            <Text type="secondary" style={{ marginTop: 8, display: "block" }}>
              {ENTERPRISE_HERO.subtitle}
            </Text>
          </Card>

          {/* 岗位 / 投递统计卡 */}
          <Row gutter={[16, 16]}>
            <Col xs={12} lg={6}>
              <Card>
                <Statistic
                  title="在招岗位"
                  value={companyStats?.jobs.byStatus.PUBLISHED ?? 0}
                  prefix={<CheckCircleOutlined />}
                />
              </Card>
            </Col>
            <Col xs={12} lg={6}>
              <Card>
                <Statistic
                  title="待审核岗位"
                  value={companyStats?.jobs.byStatus.PENDING_REVIEW ?? 0}
                  prefix={<AuditOutlined />}
                />
              </Card>
            </Col>
            <Col xs={12} lg={6}>
              <Card>
                <Statistic
                  title="收到投递"
                  value={companyStats?.applications.total ?? 0}
                  prefix={<MailOutlined />}
                />
              </Card>
            </Col>
            <Col xs={12} lg={6}>
              <Card>
                <Statistic
                  title="待处理投递"
                  value={companyStats?.applications.pending ?? 0}
                  prefix={<TeamOutlined />}
                />
              </Card>
            </Col>
          </Row>

          <Row gutter={[16, 16]}>
            <Col xs={24} lg={16}>
              <Card
                title="最近收到的投递"
                extra={
                  <Button type="link" size="small" onClick={() => navigate("/company/applications")}>
                    全部候选人 →
                  </Button>
                }
              >
                {companyStats && companyStats.recentApplications.length > 0 ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {companyStats.recentApplications.map((item) => {
                      const meta =
                        APPLICATION_STATUS_META[
                          item.status as keyof typeof APPLICATION_STATUS_META
                        ];
                      return (
                        <div
                          key={item.id}
                          onClick={() => navigate("/company/applications")}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            padding: "10px 12px",
                            border: "1px solid #e2e8f0",
                            borderRadius: 8,
                            cursor: "pointer",
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <Text strong>{item.student.name ?? item.student.studentNo}</Text>
                            <div>
                              <Text type="secondary" style={{ fontSize: 12 }}>
                                应聘「{item.job.title}」 · {item.createdAt.slice(0, 10)}
                              </Text>
                            </div>
                          </div>
                          <Tag color={meta?.color ?? "default"}>{meta?.label ?? item.status}</Tag>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <Empty description="暂无投递记录" />
                )}
              </Card>
            </Col>
            <Col xs={24} lg={8}>
              <Card title="推荐学生">
                <Text type="secondary" style={{ display: "block", marginBottom: 12 }}>
                  按岗位维度查看匹配度最高的学生推荐，进入候选人管理处理投递。
                </Text>
                <Button type="primary" onClick={() => navigate("/company/students")}>
                  查看推荐学生 →
                </Button>
              </Card>
            </Col>
          </Row>
        </>
      )}

      {role === "STUDENT" && recommendations && recommendations.items.length > 0 && (
        <Card
          title="为你推荐"
          extra={
            <Button type="link" size="small" onClick={() => navigate("/student/jobs")}>
              查看全部 →
            </Button>
          }
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {recommendations.items.map((item) => (
              <div
                key={item.job.id}
                onClick={() => navigate(`/jobs/${item.job.id}`)}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "10px 12px",
                  border: "1px solid #e2e8f0",
                  borderRadius: 8,
                  cursor: "pointer",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <Text strong>{item.job.title}</Text>
                  <div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {item.job.companyName} · {formatSalary(item.job.salaryMin, item.job.salaryMax)}
                    </Text>
                  </div>
                </div>
                {/* T17 双态 DTO：未开启态 matchScore 为 null，不展示分数 */}
                {item.matchScore != null && (
                  <Text strong style={{ color: "#0369a1", fontVariantNumeric: "tabular-nums" }}>
                    {item.matchScore}%
                  </Text>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
