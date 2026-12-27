import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  DatePicker,
  Empty,
  Input,
  InputNumber,
  Pagination,
  Progress,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from "antd";
import { ReloadOutlined, SearchOutlined, ThunderboltOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import type { Dayjs } from "dayjs";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import type {
  EducationLevel,
  EmploymentType,
  JobSearchList,
  JobSearchQuery,
  JobSearchSort,
  JobSourceType,
} from "../../api/job";
import {
  CITY_OPTIONS,
  EDUCATION_LEVEL_LABELS,
  EDUCATION_LEVEL_OPTIONS,
  EMPLOYMENT_TYPE_LABELS,
  JOB_DIRECTION_OPTIONS,
  JOB_SEARCH_SORT_OPTIONS,
  SOURCE_TYPE_OPTIONS,
  formatDeadline,
  formatSalary,
  sourceTagColor,
} from "../../api/job";
import type { MatchedJobList } from "../../api/match";
import { MATCH_HINT_DISABLED, studentMatchApi } from "../../api/student";

const { Text, Title } = Typography;
const { RangePicker } = DatePicker;

const PAGE_SIZE = 10;

/** 岗位卡片视图模型：开启态来自 /jobs/search（含匹配度），未开启态来自 /match/me/jobs（匹配 4 字段 null） */
interface JobCardItem {
  id: string;
  title: string;
  companyName: string;
  salaryMin: number | null;
  salaryMax: number | null;
  location: string;
  city: string | null;
  educationRequirement: string;
  majorRequirement: string | null;
  skillTags: string[];
  employmentType: string;
  deadline: string | null;
  publishedAt: string | null;
  source: { type: JobSourceType; label: string; sourceName: string | null };
  matchScore: number | null;
  matchReason: string | null;
}

/** 匹配度配色（与原型一致：品牌蓝渐变，≥80 高匹配） */
function matchScoreColor(score: number): string {
  if (score >= 80) return "#0369a1";
  if (score >= 60) return "#0ea5e9";
  return "#94a3b8";
}

/**
 * P13 推荐岗位列表（对应原型 #student-jobs，T10；F2-09 推荐岗位查看）：
 * - 按岗位方向/城市/薪资/学历/专业/来源/发布时间组合筛选；
 * - 排序：匹配度（默认，读取 match_results，未生成匹配结果的岗位按发布时间排在后面）/ 发布时间 / 薪资；
 * - 岗位卡片：名称、企业、薪资、地点、学历、截止时间、技能标签、来源标签、
 *   匹配度进度条与匹配理由摘要（F6-06 匹配度排序）；
 * - 关键字走 PostgreSQL tsvector 全文检索（后端 /jobs/search）；
 * - 点击卡片进入 P14 岗位详情页（/jobs/:id）。
 *
 * T17 双态适配（API-4/API-6，契约 v1.1）：挂载拉取 GET /students/me/match-status 触发惰性兜底；
 * - matchEnabled=true：数据源 /jobs/search（M1 行为不变，含匹配度与匹配理由）；
 * - matchEnabled=false：数据源切换 GET /match/me/jobs（相近岗位：顶层 matchEnabled/hint、
 *   items[].job 且 matchId/matchScore/reason/computedAt 均为 null，排序 MATCH 服务端降级为发布时间），
 *   展示 hint 提示条与「前往开启」入口，隐藏匹配度环、禁用「按匹配度排序」，
 *   关键字/专业/发布时间筛选不属 API-6 契约参数、未开启态禁用。
 */
export function StudentJobsPage() {
  const navigate = useNavigate();
  const [query, setQuery] = useState<JobSearchQuery>({ page: 1, pageSize: PAGE_SIZE, sort: "MATCH" });
  const [data, setData] = useState<{ total: number; page: number; pageSize: number; items: JobCardItem[] }>({
    total: 0,
    page: 1,
    pageSize: PAGE_SIZE,
    items: [],
  });
  const [loading, setLoading] = useState(false);
  /** 匹配开关状态（API-4）：null=尚未可知或无学生档案，按 M1 /jobs/search 兜底 */
  const [matchEnabled, setMatchEnabled] = useState<boolean | null>(null);
  const [matchHint, setMatchHint] = useState<string | null>(null);
  const { message } = App.useApp();

  // T17 API-4：挂载即拉取开关状态（调用即触发毕业学年惰性兜底；404 无档案时静默降级 M1 行为）
  useEffect(() => {
    studentMatchApi
      .getStatus()
      .then(({ data }) => {
        setMatchEnabled(data.matchEnabled);
        setMatchHint(data.hint);
      })
      .catch(() => {
        setMatchEnabled(null);
      });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (matchEnabled === false) {
        // T17 API-6 未开启态：相近岗位（契约参数不含 keyword/major/发布时间区间）
        const params: Record<string, string | number> = {
          page: query.page ?? 1,
          pageSize: query.pageSize ?? PAGE_SIZE,
          sort: query.sort ?? "MATCH",
        };
        if (query.direction) params.direction = query.direction;
        if (query.city) params.city = query.city;
        if (query.educationRequirement) params.educationRequirement = query.educationRequirement;
        if (query.employmentType) params.employmentType = query.employmentType;
        if (query.sourceType) params.sourceType = query.sourceType;
        if (query.salaryMin != null) params.salaryMin = query.salaryMin;
        if (query.salaryMax != null) params.salaryMax = query.salaryMax;
        const { data: res } = await api.get<MatchedJobList>("/match/me/jobs", { params });
        setData({
          total: res.total,
          page: res.page,
          pageSize: res.pageSize,
          items: res.items.map((item) => ({
            id: item.job.id,
            title: item.job.title,
            companyName: item.job.companyName,
            salaryMin: item.job.salaryMin,
            salaryMax: item.job.salaryMax,
            location: item.job.location,
            city: item.job.city,
            educationRequirement: item.job.educationRequirement,
            majorRequirement: item.job.majorRequirement,
            skillTags: item.job.skillTags,
            employmentType: item.job.employmentType,
            deadline: item.job.deadline,
            publishedAt: item.job.publishedAt,
            source: item.job.source as JobCardItem["source"],
            matchScore: item.matchScore,
            matchReason: item.reason,
          })),
        });
        return;
      }
      const params: Record<string, string | number> = {
        page: query.page ?? 1,
        pageSize: query.pageSize ?? PAGE_SIZE,
      };
      if (query.keyword) params.keyword = query.keyword;
      if (query.direction) params.direction = query.direction;
      if (query.city) params.city = query.city;
      if (query.major) params.major = query.major;
      if (query.educationRequirement) params.educationRequirement = query.educationRequirement;
      if (query.employmentType) params.employmentType = query.employmentType;
      if (query.sourceType) params.sourceType = query.sourceType;
      if (query.salaryMin != null) params.salaryMin = query.salaryMin;
      if (query.salaryMax != null) params.salaryMax = query.salaryMax;
      if (query.publishedFrom) params.publishedFrom = query.publishedFrom;
      if (query.publishedTo) params.publishedTo = query.publishedTo;
      if (query.sort) params.sort = query.sort;
      const { data: res } = await api.get<JobSearchList>("/jobs/search", { params });
      setData({
        total: res.total,
        page: res.page,
        pageSize: res.pageSize,
        items: res.items,
      });
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setLoading(false);
    }
  }, [query, matchEnabled]);

  useEffect(() => {
    void load();
  }, [load]);

  // T17：开关未开启时「按匹配度排序」不可用，自动切换为发布时间降序（服务端 MATCH 亦降级，双保险）
  useEffect(() => {
    if (matchEnabled === false) {
      setQuery((q) => (q.sort === "MATCH" || q.sort === undefined ? { ...q, sort: "TIME", page: 1 } : q));
    }
  }, [matchEnabled]);

  const onRangeChange = (_: unknown, dateStrings: [string, string]) => {
    setQuery((q) => ({
      ...q,
      publishedFrom: dateStrings[0] || undefined,
      publishedTo: dateStrings[1] || undefined,
      page: 1,
    }));
  };

  const rangeValue: [Dayjs, Dayjs] | null =
    query.publishedFrom && query.publishedTo
      ? [dayjs(query.publishedFrom), dayjs(query.publishedTo)]
      : null;

  const reset = () => {
    setQuery({ page: 1, pageSize: PAGE_SIZE, sort: matchEnabled === false ? "TIME" : "MATCH" });
    void message.success("筛选条件已重置");
  };

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 16,
        }}
      >
        <div>
          <Title level={4} style={{ marginBottom: 4 }}>
            推荐岗位
          </Title>
          <Text type="secondary">
            {matchEnabled === false
              ? "匹配未开启：展示与你相关的在招岗位，开启匹配后可查看匹配度"
              : "基于你的简历实时匹配，支持多条件筛选与匹配度排序"}
          </Text>
        </div>
        <Tag style={{ marginInlineEnd: 0 }}>共 {data.total} 个岗位</Tag>
      </div>

      {matchEnabled === false ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message={matchHint ?? MATCH_HINT_DISABLED}
          description="你尚未开启企业双向匹配：以下为相近在招岗位（不计匹配度）。开启后系统将按你的简历计算匹配度并推荐。"
          action={
            <Button size="small" type="primary" onClick={() => navigate("/student/privacy")}>
              前往开启
            </Button>
          }
        />
      ) : (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="匹配度由匹配引擎（规则打分 + AI 语义）实时计算；尚未生成匹配结果的岗位按发布时间排在列表后方。"
        />
      )}

      <Card style={{ marginBottom: 16 }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 12,
            alignItems: "flex-end",
          }}
        >
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              关键字
            </Text>
            <Input
              allowClear
              disabled={matchEnabled === false}
              prefix={<SearchOutlined style={{ color: "#94a3b8" }} />}
              placeholder={matchEnabled === false ? "匹配未开启时不可用" : "岗位 / 企业 / 技能"}
              style={{ width: 180 }}
              onPressEnter={(e) =>
                setQuery((q) => ({ ...q, keyword: (e.target as HTMLInputElement).value || undefined, page: 1 }))
              }
              onBlur={(e) =>
                setQuery((q) => ({ ...q, keyword: e.target.value || undefined, page: 1 }))
              }
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              岗位方向
            </Text>
            <Select
              allowClear
              showSearch
              placeholder="全部方向"
              style={{ width: 130 }}
              options={JOB_DIRECTION_OPTIONS}
              value={query.direction}
              onChange={(v) => setQuery((q) => ({ ...q, direction: v, page: 1 }))}
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              城市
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
              薪资区间（元/月）
            </Text>
            <Space.Compact>
              <InputNumber
                min={0}
                placeholder="最低"
                style={{ width: 92 }}
                value={query.salaryMin}
                onChange={(v) => setQuery((q) => ({ ...q, salaryMin: v ?? undefined, page: 1 }))}
              />
              <InputNumber
                min={0}
                placeholder="最高"
                style={{ width: 92 }}
                value={query.salaryMax}
                onChange={(v) => setQuery((q) => ({ ...q, salaryMax: v ?? undefined, page: 1 }))}
              />
            </Space.Compact>
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              学历要求
            </Text>
            <Select
              allowClear
              placeholder="全部"
              style={{ width: 92 }}
              options={EDUCATION_LEVEL_OPTIONS.filter((o) => o.value !== "ANY")}
              value={query.educationRequirement}
              onChange={(v) => setQuery((q) => ({ ...q, educationRequirement: v, page: 1 }))}
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              专业
            </Text>
            <Input
              allowClear
              disabled={matchEnabled === false}
              placeholder="如 计算机"
              style={{ width: 120 }}
              onPressEnter={(e) =>
                setQuery((q) => ({ ...q, major: (e.target as HTMLInputElement).value || undefined, page: 1 }))
              }
              onBlur={(e) =>
                setQuery((q) => ({ ...q, major: e.target.value || undefined, page: 1 }))
              }
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              来源
            </Text>
            <Select
              allowClear
              placeholder="全部来源"
              style={{ width: 120 }}
              options={SOURCE_TYPE_OPTIONS}
              value={query.sourceType}
              onChange={(v) => setQuery((q) => ({ ...q, sourceType: v, page: 1 }))}
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              发布时间
            </Text>
            <RangePicker
              style={{ width: 230 }}
              disabled={matchEnabled === false}
              onChange={onRangeChange}
              value={rangeValue}
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              排序
            </Text>
            <Select
              style={{ width: 130 }}
              value={query.sort ?? "MATCH"}
              options={JOB_SEARCH_SORT_OPTIONS.map((o) =>
                o.value === "MATCH" && matchEnabled === false ? { ...o, disabled: true } : o,
              )}
              onChange={(v) => setQuery((q) => ({ ...q, sort: v as JobSearchSort, page: 1 }))}
            />
          </div>
          <Space>
            <Button onClick={reset}>重置</Button>
            <Button icon={<ReloadOutlined />} onClick={() => void load()}>
              刷新
            </Button>
          </Space>
        </div>
      </Card>

      <Spin spinning={loading}>
        {data.items.length === 0 && !loading ? (
          <Card>
            <Empty description="暂无符合条件的岗位，可调整筛选条件或完善简历提高匹配度" />
          </Card>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {data.items.map((job) => (
              <Card
                key={job.id}
                hoverable
                styles={{ body: { display: "flex", justifyContent: "space-between", gap: 16 } }}
                onClick={() => navigate(`/jobs/${job.id}`)}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{job.title}</div>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {job.companyName}
                  </Text>
                  <div
                    style={{
                      display: "flex",
                      gap: 16,
                      fontSize: 12,
                      color: "#64748b",
                      marginTop: 6,
                      flexWrap: "wrap",
                    }}
                  >
                    <span style={{ color: "#0369a1", fontWeight: 600 }}>
                      {formatSalary(job.salaryMin, job.salaryMax)}
                    </span>
                    <span>{job.location}</span>
                    <span>{EDUCATION_LEVEL_LABELS[job.educationRequirement as EducationLevel] ?? job.educationRequirement}</span>
                    <span>{EMPLOYMENT_TYPE_LABELS[job.employmentType as EmploymentType] ?? job.employmentType}</span>
                    <span>{formatDeadline(job.deadline)}</span>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                    <Tag color={sourceTagColor(job.source.type)} style={{ marginInlineEnd: 0 }}>
                      {job.source.label}
                    </Tag>
                    {job.skillTags.slice(0, 6).map((t) => (
                      <Tag key={t} style={{ marginInlineEnd: 0 }}>
                        {t}
                      </Tag>
                    ))}
                  </div>
                  {job.matchReason && (
                    <Text
                      type="secondary"
                      ellipsis
                      style={{ display: "block", fontSize: 12, marginTop: 8, maxWidth: 560 }}
                    >
                      <ThunderboltOutlined style={{ color: "#0369a1", marginInlineEnd: 4 }} />
                      匹配理由：{job.matchReason}
                    </Text>
                  )}
                </div>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-end",
                    justifyContent: "center",
                    gap: 6,
                    minWidth: 130,
                  }}
                >
                  {job.matchScore != null && (
                    <Progress
                      percent={job.matchScore}
                      size={["110", 8]}
                      strokeColor={matchScoreColor(job.matchScore)}
                      format={(p) => <span style={{ fontWeight: 600, color: matchScoreColor(p ?? 0) }}>{p}%</span>}
                    />
                  )}
                  <Button
                    size="small"
                    type="primary"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate(`/jobs/${job.id}`);
                    }}
                  >
                    查看详情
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
    </div>
  );
}
