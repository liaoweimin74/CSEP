import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  App,
  Avatar,
  Button,
  Card,
  Drawer,
  Empty,
  Input,
  Pagination,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from "antd";
import { ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { api, silentConfig } from "../../api/client";
import type { JobOwnList, JobOwnItem } from "../../api/job";
import { CITY_OPTIONS, EDUCATION_LEVEL_OPTIONS, formatSalary } from "../../api/job";
import type {
  EnterpriseMatchStudentsQuery,
  MatchDetailResponse,
  MatchStudentSort,
  MatchedStudentItem,
  MatchedStudentList,
} from "../../api/match";
import { MATCH_STUDENT_SORT_OPTIONS } from "../../api/match";
import { MatchAnalysisPanel } from "../../components/match/MatchAnalysisPanel";
import { MatchScoreRing } from "../../components/match/MatchScoreRing";

const { Text, Title } = Typography;

const PAGE_SIZE = 10;

/**
 * P24 推荐学生（对应原型 #page-company-students，T14；F3-3/F6-3/F6-5）：
 * - 选择本企业「已发布且在招」岗位，展示该岗位下全部可参与学生的匹配结果
 *   （数据来自 T13 异步流水线落库的 match_results，GET /match/jobs/:jobId/students）；
 * - 默认匹配度降序，可切换「最近更新」（学生资料更新时间）排序；
 *   筛选：专业/学历/期望城市（原型 P24 筛选栏）；
 * - 学生卡片：姓名、学校/专业/学历/毕业年份、技能标签、匹配理由摘要、匹配度环；
 *   「查看匹配明细」抽屉展示 6 维得分明细与匹配理由（F6-4 可解释，双方可见）；
 * - 仅展示隐私档位「对企业可见」的学生（F2-2，后端查询时复核）。
 */
export function CompanyStudentsPage() {
  const navigate = useNavigate();
  const { message } = App.useApp();

  // 本企业在招岗位（推荐学生按岗位维度展示）
  const [jobs, setJobs] = useState<JobOwnItem[]>([]);
  const [jobsLoading, setJobsLoading] = useState(true);
  const [jobId, setJobId] = useState<string | null>(null);

  const [query, setQuery] = useState<EnterpriseMatchStudentsQuery>({
    page: 1,
    pageSize: PAGE_SIZE,
    sort: "MATCH",
  });
  const [data, setData] = useState<MatchedStudentList>({
    total: 0,
    page: 1,
    pageSize: PAGE_SIZE,
    items: [],
  });
  const [loading, setLoading] = useState(false);

  // 匹配明细抽屉
  const [detail, setDetail] = useState<MatchDetailResponse | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailFor, setDetailFor] = useState<string>("");

  const loadJobs = useCallback(async () => {
    setJobsLoading(true);
    try {
      // 只取在招岗位（已发布）：匹配引擎仅对在招岗位出结果
      const { data: res } = await api.get<JobOwnList>("/jobs/mine", {
        params: { status: "PUBLISHED", page: 1, pageSize: 50 },
      });
      setJobs(res.items);
      setJobId((current) => current ?? res.items[0]?.id ?? null);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setJobsLoading(false);
    }
  }, []);

  const loadStudents = useCallback(async () => {
    if (!jobId) {
      setData({ total: 0, page: 1, pageSize: PAGE_SIZE, items: [] });
      return;
    }
    setLoading(true);
    try {
      const params: Record<string, string | number> = {
        page: query.page ?? 1,
        pageSize: query.pageSize ?? PAGE_SIZE,
        sort: query.sort ?? "MATCH",
      };
      if (query.major) params.major = query.major;
      if (query.degree) params.degree = query.degree;
      if (query.city) params.city = query.city;
      const { data: res } = await api.get<MatchedStudentList>(
        `/match/jobs/${jobId}/students`,
        { params },
      );
      setData(res);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setLoading(false);
    }
  }, [jobId, query]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    void loadStudents();
  }, [loadStudents]);

  const openDetail = async (item: MatchedStudentItem) => {
    if (!jobId) return;
    setDetailFor(item.student.name);
    setDetailOpen(true);
    setDetailLoading(true);
    setDetail(null);
    try {
      const { data: res } = await api.get<MatchDetailResponse>(
        `/match/jobs/${jobId}/students/${item.student.studentId}`,
        silentConfig(),
      );
      setDetail(res);
    } catch {
      void message.warning("暂无法查看该学生的匹配明细");
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const reset = () => {
    setQuery({ page: 1, pageSize: PAGE_SIZE, sort: "MATCH" });
    void message.success("筛选条件已重置");
  };

  const selectedJob = jobs.find((j) => j.id === jobId);

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 16,
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <div>
          <Title level={4} style={{ marginBottom: 4 }}>
            推荐学生
          </Title>
          <Text type="secondary">按匹配度排序展示符合条件（对企业可见）的学生</Text>
        </div>
        <Tag style={{ marginInlineEnd: 0 }}>共 {data.total} 人</Tag>
      </div>

      <Card style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              在招岗位
            </Text>
            <Select
              showSearch
              optionFilterProp="label"
              style={{ width: 280 }}
              placeholder={jobsLoading ? "加载中…" : "选择岗位"}
              value={jobId ?? undefined}
              loading={jobsLoading}
              options={jobs.map((j) => ({
                value: j.id,
                label: `${j.title}（${j.city ?? j.location}）`,
              }))}
              onChange={(v) => {
                setJobId(v);
                setQuery((q) => ({ ...q, page: 1 }));
              }}
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              专业
            </Text>
            <Input
              allowClear
              prefix={<SearchOutlined style={{ color: "#94a3b8" }} />}
              placeholder="如 计算机"
              style={{ width: 140 }}
              onPressEnter={(e) =>
                setQuery((q) => ({ ...q, major: (e.target as HTMLInputElement).value || undefined, page: 1 }))
              }
              onBlur={(e) => setQuery((q) => ({ ...q, major: e.target.value || undefined, page: 1 }))}
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              学历
            </Text>
            <Select
              allowClear
              placeholder="全部学历"
              style={{ width: 100 }}
              options={EDUCATION_LEVEL_OPTIONS.filter((o) => o.value !== "ANY")}
              value={query.degree}
              onChange={(v) => setQuery((q) => ({ ...q, degree: v || undefined, page: 1 }))}
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              期望城市
            </Text>
            <Select
              allowClear
              showSearch
              placeholder="全部城市"
              style={{ width: 110 }}
              options={CITY_OPTIONS}
              value={query.city}
              onChange={(v) => setQuery((q) => ({ ...q, city: v, page: 1 }))}
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              排序
            </Text>
            <Select
              style={{ width: 130 }}
              value={query.sort ?? "MATCH"}
              options={MATCH_STUDENT_SORT_OPTIONS}
              onChange={(v) => setQuery((q) => ({ ...q, sort: v as MatchStudentSort, page: 1 }))}
            />
          </div>
          <Space>
            <Button onClick={reset}>重置</Button>
            <Button icon={<ReloadOutlined />} onClick={() => void loadStudents()}>
              刷新
            </Button>
          </Space>
        </div>
        {selectedJob && (
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginTop: 10 }}>
            当前岗位：{selectedJob.title} · {formatSalary(selectedJob.salaryMin, selectedJob.salaryMax)} ·{" "}
            {selectedJob.city ?? selectedJob.location}
          </Text>
        )}
      </Card>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="匹配结果由匹配引擎（规则打分 + AI 语义）异步计算；仅展示隐私档位为「对企业可见」的学生，学生撤回授权后即退出本列表。"
      />

      <Spin spinning={loading}>
        {!jobId && !jobsLoading ? (
          <Card>
            <Empty
              description="暂无已发布岗位：请先在「岗位发布」创建岗位并通过就业办审核，审核通过后自动参与匹配"
              style={{ padding: 24 }}
            >
              <Button type="primary" onClick={() => navigate("/company/jobs/publish")}>
                去发布岗位
              </Button>
            </Empty>
          </Card>
        ) : data.items.length === 0 && !loading ? (
          <Card>
            <Empty description="该岗位暂无匹配结果：匹配任务异步计算，学生完善资料并授权后自动生成" />
          </Card>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {data.items.map((item) => (
              <Card key={item.matchId} hoverable styles={{ body: { display: "flex", gap: 16 } }}>
                <div style={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
                  <Avatar style={{ backgroundColor: "#0369a1" }} size={44}>
                    {item.student.name.slice(0, 1)}
                  </Avatar>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{item.student.name}</div>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {item.student.school} · {item.student.major} ·{" "}
                    {EDUCATION_LEVEL_OPTIONS.find((o) => o.value === item.student.degree)?.label ??
                      item.student.degree}{" "}
                    · {item.student.graduationYear}届
                  </Text>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                    {item.student.expectedJobDirection && (
                      <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                        意向：{item.student.expectedJobDirection}
                      </Tag>
                    )}
                    {item.student.skills.slice(0, 6).map((t) => (
                      <Tag key={t} style={{ marginInlineEnd: 0 }}>
                        {t}
                      </Tag>
                    ))}
                  </div>
                  <Text
                    type="secondary"
                    ellipsis
                    style={{ display: "block", fontSize: 12, marginTop: 8, maxWidth: 560 }}
                  >
                    匹配理由：{item.reason}
                  </Text>
                </div>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-end",
                    justifyContent: "center",
                    gap: 6,
                  }}
                >
                  <MatchScoreRing score={item.matchScore} size={64} />
                  <Button size="small" type="primary" onClick={() => void openDetail(item)}>
                    查看匹配明细
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </Spin>

      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
        <Pagination
          current={data.page}
          pageSize={data.pageSize}
          total={data.total}
          showSizeChanger={false}
          showTotal={(t) => `共 ${t} 条`}
          onChange={(p) => setQuery((q) => ({ ...q, page: p }))}
        />
      </div>

      <Drawer
        title={`匹配明细 · ${detailFor}`}
        width={560}
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        destroyOnClose
      >
        {detailLoading ? (
          <div style={{ display: "flex", justifyContent: "center", padding: 48 }}>
            <Spin />
          </div>
        ) : detail ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <Card size="small" style={{ backgroundColor: "#f8fafc" }}>
              <div style={{ fontWeight: 600 }}>
                {detail.student?.name} · {detail.student?.major} ·{" "}
                {EDUCATION_LEVEL_OPTIONS.find((o) => o.value === detail.student?.degree)?.label ??
                  detail.student?.degree}{" "}
                · {detail.student?.graduationYear}届
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                {detail.student?.skills.map((t) => (
                  <Tag key={t} style={{ marginInlineEnd: 0 }}>
                    {t}
                  </Tag>
                ))}
              </div>
              {detail.student?.summary && (
                <Text type="secondary" style={{ fontSize: 12, display: "block", marginTop: 8 }}>
                  {detail.student.summary}
                </Text>
              )}
            </Card>
            <MatchAnalysisPanel detail={detail} />
          </div>
        ) : (
          <Empty description="未获取到匹配明细" />
        )}
      </Drawer>
    </div>
  );
}
