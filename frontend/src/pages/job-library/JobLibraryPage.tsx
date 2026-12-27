import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Empty,
  Input,
  InputNumber,
  Pagination,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from "antd";
import { EyeOutlined, ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import type { JobLibraryList, JobLibraryQuery } from "../../api/job";
import {
  CITY_OPTIONS,
  EDUCATION_LEVEL_LABELS,
  EDUCATION_LEVEL_OPTIONS,
  EMPLOYMENT_TYPE_LABELS,
  EMPLOYMENT_TYPE_OPTIONS,
  SOURCE_TYPE_OPTIONS,
  formatDeadline,
  formatSalary,
  sourceTagColor,
} from "../../api/job";

const { Text, Title } = Typography;

const PAGE_SIZE = 10;

/**
 * P30 岗位库（对应原型 #page-job-library，F4-01~F4-04）：
 * - 手工发布与互联网抓取的岗位统一展示，来源标签区分（手工=绿 / 抓取=蓝，含源名）；
 * - 多条件组合筛选：关键字、城市、来源、工作性质、学历、薪资区间；按发布时间/薪资排序；
 * - 仅展示「已发布且未过期」岗位（过期/下架由后端统一过滤）；
 * - 查看详情：跳转 P14 岗位详情页（/jobs/:id，T10 接入）；P13 学生推荐岗位列表
 *   （含匹配度排序与展示）同样由 T10 提供。
 */
export function JobLibraryPage() {
  const navigate = useNavigate();
  const [query, setQuery] = useState<JobLibraryQuery>({ page: 1, pageSize: PAGE_SIZE });
  const [data, setData] = useState<JobLibraryList>({ total: 0, page: 1, pageSize: PAGE_SIZE, items: [] });
  const [loading, setLoading] = useState(false);
  const { message } = App.useApp();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string | number> = { page: query.page ?? 1, pageSize: query.pageSize ?? PAGE_SIZE };
      if (query.keyword) params.keyword = query.keyword;
      if (query.city) params.city = query.city;
      if (query.sourceType) params.sourceType = query.sourceType;
      if (query.employmentType) params.employmentType = query.employmentType;
      if (query.educationRequirement) params.educationRequirement = query.educationRequirement;
      if (query.salaryMin != null) params.salaryMin = query.salaryMin;
      if (query.salaryMax != null) params.salaryMax = query.salaryMax;
      if (query.sort) params.sort = query.sort;
      const { data: res } = await api.get<JobLibraryList>("/jobs", { params });
      setData(res);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = (id: string) => navigate(`/jobs/${id}`);

  const reset = () => {
    setQuery({ page: 1, pageSize: PAGE_SIZE });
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
            岗位库
          </Title>
          <Text type="secondary">统一展示手工发布与互联网抓取的招聘信息，来源清晰可查</Text>
        </div>
        <Tag style={{ marginInlineEnd: 0 }}>共 {data.total} 个岗位</Tag>
      </div>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="抓取数据源为政府/公共服务平台公开数据与官方接口、大厂公开发布的校招公告；每日定时抓取，严格遵守 robots 与限速。"
      />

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
              prefix={<SearchOutlined style={{ color: "#94a3b8" }} />}
              placeholder="岗位名称 / 企业名称"
              style={{ width: 200 }}
              onPressEnter={(e) => setQuery((q) => ({ ...q, keyword: (e.target as HTMLInputElement).value || undefined, page: 1 }))}
              onBlur={(e) => setQuery((q) => ({ ...q, keyword: e.target.value || undefined, page: 1 }))}
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              城市
            </Text>
            <Select
              allowClear
              placeholder="全部城市"
              style={{ width: 120 }}
              options={CITY_OPTIONS}
              value={query.city}
              onChange={(v) => setQuery((q) => ({ ...q, city: v, page: 1 }))}
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              来源
            </Text>
            <Select
              allowClear
              placeholder="全部来源"
              style={{ width: 140 }}
              options={SOURCE_TYPE_OPTIONS}
              value={query.sourceType}
              onChange={(v) => setQuery((q) => ({ ...q, sourceType: v, page: 1 }))}
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              工作性质
            </Text>
            <Select
              allowClear
              placeholder="全部"
              style={{ width: 100 }}
              options={EMPLOYMENT_TYPE_OPTIONS}
              value={query.employmentType}
              onChange={(v) => setQuery((q) => ({ ...q, employmentType: v, page: 1 }))}
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              学历要求
            </Text>
            <Select
              allowClear
              placeholder="全部"
              style={{ width: 100 }}
              options={EDUCATION_LEVEL_OPTIONS.filter((o) => o.value !== "ANY")}
              value={query.educationRequirement}
              onChange={(v) => setQuery((q) => ({ ...q, educationRequirement: v, page: 1 }))}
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
                style={{ width: 96 }}
                value={query.salaryMin}
                onChange={(v) => setQuery((q) => ({ ...q, salaryMin: v ?? undefined, page: 1 }))}
              />
              <InputNumber
                min={0}
                placeholder="最高"
                style={{ width: 96 }}
                value={query.salaryMax}
                onChange={(v) => setQuery((q) => ({ ...q, salaryMax: v ?? undefined, page: 1 }))}
              />
            </Space.Compact>
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 4, fontSize: 12 }}>
              排序
            </Text>
            <Select
              style={{ width: 140 }}
              value={query.sort ?? "TIME"}
              options={[
                { value: "TIME", label: "发布时间 ↓" },
                { value: "SALARY", label: "薪资上限 ↓" },
              ]}
              onChange={(v) => setQuery((q) => ({ ...q, sort: v, page: 1 }))}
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
            <Empty description="暂无符合条件的岗位" />
          </Card>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {data.items.map((job) => (
              <Card
                key={job.id}
                hoverable
                styles={{ body: { display: "flex", justifyContent: "space-between", gap: 16 } }}
                onClick={() => openDetail(job.id)}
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
                    }}
                  >
                    <span style={{ color: "#0369a1", fontWeight: 600 }}>
                      {formatSalary(job.salaryMin, job.salaryMax)}
                    </span>
                    <span>{job.location}</span>
                    <span>{EDUCATION_LEVEL_LABELS[job.educationRequirement]}</span>
                    <span>{EMPLOYMENT_TYPE_LABELS[job.employmentType]}</span>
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
                </div>
                <div style={{ display: "flex", alignItems: "center" }}>
                  <Button
                    size="small"
                    icon={<EyeOutlined />}
                    onClick={(e) => {
                      e.stopPropagation();
                      openDetail(job.id);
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
