import { useEffect, useState } from "react";
import { Button, Card, Descriptions, Empty, Tag, Typography } from "antd";
import { useNavigate } from "react-router-dom";
import { useAuthStore } from "../stores/auth";
import { ROLE_HOME, ROLE_LABELS } from "../auth/roles";
import type { Role } from "../auth/roles";
import { api, silentConfig } from "../api/client";
import { useAuthStorePersisted } from "../auth/useAuthStorePersisted";
import type { MatchedJobList } from "../api/match";
import { formatSalary } from "../api/job";

const { Text } = Typography;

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
        <p style={{ marginTop: 16, color: "#64748b" }}>
          业务功能（简历/岗位/匹配/投递等）由后续 M1 任务逐步开放；当前首页：
          {ROLE_HOME[user.role]}
        </p>
      </Card>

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
