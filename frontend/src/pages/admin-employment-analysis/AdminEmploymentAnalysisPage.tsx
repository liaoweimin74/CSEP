import { useCallback, useEffect, useMemo, useState } from "react";
import {
  App,
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Modal,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { DownloadOutlined, ProfileOutlined, ReloadOutlined } from "@ant-design/icons";
import {
  fetchCompanyProfile,
  DEGREE_LABELS,
  DESTINATION_LABELS,
  exportAnalysisUrl,
  fetchEnterpriseSummary,
  fetchStudentRecords,
  fetchStudentRecordProfile,
  fetchStudentSummary,
} from "../../api/analytics";
import type {
  CompanyProfile,
  EnterpriseAnalysisSummary,
  StudentAnalysisSummary,
  StudentRecordDetail,
  StudentRecordProfile,
} from "../../api/analytics";
import { SimpleChart } from "../../components/charts/SimpleChart";

const { Text } = Typography;

/** 毕业年份选项（近 6 届） */
const YEAR_OPTIONS = [2026, 2025, 2024, 2023, 2022, 2021].map((y) => ({ value: y, label: `${y} 届` }));

/** F11-05 能力雷达等个体画像入口在学生审核页；历史记录画像在此页抽屉内查看 */
function percentText(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : `${value}%`;
}

function salaryText(min: number | null, max: number | null): string {
  if (min === null && max === null) return "—";
  if (min !== null && max !== null && min !== max) return `${min}~${max}`;
  return String(min ?? max);
}

/**
 * P47 就业数据分析（就业办）：
 * - 「学生就业分析」tab：F11-05 指标卡 + 去向/行业/性质/地区分布 + 学院对比 + 逐年趋势 + 明细表（个体档案抽屉）；
 * - 「企业岗位需求分析」tab：F11-06 企业 KPI + 需求趋势 + 行业/方向/技能/薪资/学历/专业分布 + 企业档案抽屉；
 * - F11-07 三格式导出（与页面统计同源）。
 */
export function AdminEmploymentAnalysisPage() {
  const [tab, setTab] = useState<"student" | "enterprise">("student");

  // ---- 学生分析状态 ----
  const [studentSummary, setStudentSummary] = useState<StudentAnalysisSummary | null>(null);
  const [studentLoading, setStudentLoading] = useState(false);
  const [sYear, setSYear] = useState<number | undefined>(2025);
  const [sCollege, setSCollege] = useState<string>();
  const [sMajor, setSMajor] = useState<string>();
  const [sDegree, setSDegree] = useState<string>();
  const [regionCity, setRegionCity] = useState<string>();
  const [sPage, setSPage] = useState(1);
  const [sRecords, setSRecords] = useState<{ total: number; items: StudentRecordDetail[] }>({ total: 0, items: [] });
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [recordProfile, setRecordProfile] = useState<StudentRecordProfile | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);

  // ---- 企业分析状态 ----
  const [entSummary, setEntSummary] = useState<EnterpriseAnalysisSummary | null>(null);
  const [entLoading, setEntLoading] = useState(false);
  const [eSource, setESource] = useState<"ALL" | "HISTORY" | "PLATFORM">("ALL");
  const [eIndustry, setEIndustry] = useState<string>();
  const [eEnterprise, setEEnterprise] = useState<string>();
  const [companyProfileName, setCompanyProfileName] = useState<string | null>(null);

  const { message } = App.useApp();

  const studentFilters = useMemo(
    () => ({
      graduationYear: sYear,
      college: sCollege || undefined,
      majors: sMajor || undefined,
      degree: sDegree || undefined,
    }),
    [sYear, sCollege, sMajor, sDegree],
  );

  const loadStudent = useCallback(async () => {
    setStudentLoading(true);
    try {
      setStudentSummary(await fetchStudentSummary(studentFilters));
    } catch {
      // 拦截器提示
    } finally {
      setStudentLoading(false);
    }
  }, [studentFilters]);

  const loadStudentRecords = useCallback(async () => {
    setRecordsLoading(true);
    try {
      setSRecords(await fetchStudentRecords({ ...studentFilters, page: sPage, pageSize: 10 }));
    } catch {
      // 拦截器提示
    } finally {
      setRecordsLoading(false);
    }
  }, [studentFilters, sPage]);

  const entFilters = useMemo(
    () => ({ source: eSource, industry: eIndustry || undefined, enterprise: eEnterprise || undefined }),
    [eSource, eIndustry, eEnterprise],
  );

  const loadEnterprise = useCallback(async () => {
    setEntLoading(true);
    try {
      setEntSummary(await fetchEnterpriseSummary(entFilters));
    } catch {
      // 拦截器提示
    } finally {
      setEntLoading(false);
    }
  }, [entFilters]);

  useEffect(() => {
    if (tab === "student") void loadStudent();
  }, [tab, loadStudent]);
  useEffect(() => {
    if (tab === "student") void loadStudentRecords();
  }, [tab, loadStudentRecords]);
  useEffect(() => {
    if (tab === "enterprise") void loadEnterprise();
  }, [tab, loadEnterprise]);

  const openRecordProfile = async (record: StudentRecordDetail) => {
    try {
      const profile = await fetchStudentRecordProfile(record.id);
      setRecordProfile(profile);
      setProfileOpen(true);
    } catch {
      message.error("个体档案加载失败");
    }
  };

  // 明细表列（F11-05）
  const recordColumns = useMemo<ColumnsType<StudentRecordDetail>>(
    () => [
      { title: "毕业年份", dataIndex: "graduationYear", width: 90 },
      { title: "学号", dataIndex: "studentNo", width: 120 },
      { title: "姓名", dataIndex: "name", width: 90 },
      { title: "学院", dataIndex: "college", width: 130, ellipsis: true },
      { title: "专业", dataIndex: "major", width: 150, ellipsis: true },
      {
        title: "学历",
        dataIndex: "degree",
        width: 70,
        render: (d: string) => DEGREE_LABELS[d] ?? d,
      },
      {
        title: "去向",
        dataIndex: "destinationType",
        width: 90,
        render: (t: string) => <Tag color={t === "UNEMPLOYED" ? "orange" : "blue"}>{DESTINATION_LABELS[t] ?? t}</Tag>,
      },
      { title: "单位", dataIndex: "employer", width: 180, ellipsis: true, render: (v: string | null) => v || "—" },
      { title: "城市", dataIndex: "city", width: 90, render: (v: string | null) => v || "—" },
      {
        title: "薪资",
        key: "salary",
        width: 110,
        render: (_, r) => salaryText(r.salaryMin, r.salaryMax),
      },
      {
        title: "操作",
        key: "actions",
        width: 90,
        render: (_, r) => (
          <Button size="small" icon={<ProfileOutlined />} onClick={() => void openRecordProfile(r)}>
            画像
          </Button>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // 企业列表列（F11-06）
  const companyColumns = useMemo<ColumnsType<EnterpriseAnalysisSummary["companies"][number]>>(
    () => [
      { title: "企业名称", dataIndex: "name", width: 220, ellipsis: true },
      {
        title: "入驻状态",
        dataIndex: "settled",
        width: 100,
        render: (settled: boolean) => (settled ? <Tag color="green">已入驻</Tag> : <Tag>未入驻</Tag>),
      },
      { title: "行业", dataIndex: "industry", width: 160, ellipsis: true, render: (v: string | null) => v || "—" },
      { title: "历史录用", dataIndex: "historyCount", width: 100, align: "right" },
      { title: "在招岗位", dataIndex: "platformJobCount", width: 100, align: "right" },
      {
        title: "操作",
        key: "actions",
        width: 90,
        render: (_, r) => (
          <Button size="small" icon={<ProfileOutlined />} onClick={() => setCompanyProfileName(r.name)}>
            档案
          </Button>
        ),
      },
    ],
    [],
  );

  const exportFilters = useMemo(() => {
    if (tab === "student") {
      return {
        graduationYear: sYear,
        college: sCollege,
        majors: sMajor,
        degree: sDegree,
      } as Record<string, string | number | undefined>;
    }
    return { source: eSource, industry: eIndustry, enterprise: eEnterprise } as Record<string, string | number | undefined>;
  }, [tab, sYear, sCollege, sMajor, sDegree, eSource, eIndustry, eEnterprise]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Card
        title="就业数据分析"
        extra={
          <Space>
            <Segmented
              value={tab}
              onChange={(v) => setTab(v as "student" | "enterprise")}
              options={[
                { value: "student", label: "学生就业分析" },
                { value: "enterprise", label: "企业岗位需求分析" },
              ]}
            />
            <Button
              icon={<DownloadOutlined />}
              onClick={() => window.open(exportAnalysisUrl(tab, "xls", exportFilters))}
            >
              导出 Excel
            </Button>
            <Button icon={<DownloadOutlined />} onClick={() => window.open(exportAnalysisUrl(tab, "csv", exportFilters))}>
              导出 CSV
            </Button>
            <Button icon={<DownloadOutlined />} onClick={() => window.open(exportAnalysisUrl(tab, "pdf", exportFilters))}>
              导出 PDF
            </Button>
          </Space>
        }
      >
        {tab === "student" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* 筛选：主轴 = 学院 / 专业 / 毕业年份 / 学历 */}
            <Space wrap>
              <Select
                placeholder="毕业年份"
                allowClear
                style={{ width: 120 }}
                options={YEAR_OPTIONS}
                value={sYear}
                onChange={(v) => {
                  setSYear(v);
                  setSPage(1);
                }}
              />
              <Input
                placeholder="学院"
                allowClear
                style={{ width: 140 }}
                value={sCollege}
                onChange={(e) => {
                  setSCollege(e.target.value);
                  setSPage(1);
                }}
              />
              <Input
                placeholder="专业"
                allowClear
                style={{ width: 150 }}
                value={sMajor}
                onChange={(e) => {
                  setSMajor(e.target.value);
                  setSPage(1);
                }}
              />
              <Select
                placeholder="学历"
                allowClear
                style={{ width: 110 }}
                options={Object.entries(DEGREE_LABELS).map(([value, label]) => ({ value, label }))}
                value={sDegree}
                onChange={(v) => {
                  setSDegree(v);
                  setSPage(1);
                }}
              />
              <Button icon={<ReloadOutlined />} onClick={() => void loadStudent()}>
                刷新
              </Button>
            </Space>

            {studentLoading || !studentSummary ? (
              <Spin />
            ) : (
              <>
                {/* 指标卡：就业率=(就业+出国+自由职业)/总数 */}
                <Row gutter={16}>
                  <Col span={4}>
                    <Card size="small">
                      <Statistic title="统计总数" value={studentSummary.kpi.total} />
                    </Card>
                  </Col>
                  <Col span={4}>
                    <Card size="small">
                      <Statistic title="就业率" value={studentSummary.kpi.employmentRate} suffix="%" />
                    </Card>
                  </Col>
                  <Col span={4}>
                    <Card size="small">
                      <Statistic title="升学率" value={studentSummary.kpi.furtherStudyRate} suffix="%" />
                    </Card>
                  </Col>
                  <Col span={4}>
                    <Card size="small">
                      <Statistic title="待就业率" value={studentSummary.kpi.unemployedRate} suffix="%" />
                    </Card>
                  </Col>
                  <Col span={8}>
                    <Card size="small">
                      <Statistic
                        title="平均薪资（元/月）"
                        value={
                          studentSummary.kpi.avgSalaryMin !== null
                            ? salaryText(studentSummary.kpi.avgSalaryMin, studentSummary.kpi.avgSalaryMax)
                            : "—"
                        }
                      />
                    </Card>
                  </Col>
                </Row>

                <Row gutter={16}>
                  <Col span={8}>
                    <Card size="small" title="去向分布">
                      {studentSummary.destinationDistribution.length ? (
                        <SimpleChart
                          type="doughnut"
                          labels={studentSummary.destinationDistribution.map((d) => d.name)}
                          datasets={[{ label: "人数", data: studentSummary.destinationDistribution.map((d) => d.count) }]}
                        />
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                    </Card>
                  </Col>
                  <Col span={8}>
                    <Card size="small" title="行业分布 Top10">
                      {studentSummary.industryDistribution.length ? (
                        <SimpleChart
                          type="bar"
                          labels={studentSummary.industryDistribution.slice(0, 10).map((d) => d.name)}
                          datasets={[{ label: "人数", data: studentSummary.industryDistribution.slice(0, 10).map((d) => d.count) }]}
                        />
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                    </Card>
                  </Col>
                  <Col span={8}>
                    <Card size="small" title="单位性质分布">
                      {studentSummary.orgNatureDistribution.length ? (
                        <SimpleChart
                          type="pie"
                          labels={studentSummary.orgNatureDistribution.map((d) => d.name)}
                          datasets={[{ label: "人数", data: studentSummary.orgNatureDistribution.map((d) => d.count) }]}
                        />
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                    </Card>
                  </Col>
                </Row>

                <Row gutter={16}>
                  <Col span={12}>
                    <Card size="small" title="就业地区分布（按大区聚合，点击城市可下钻）">
                      {studentSummary.regionDistribution.length ? (
                        <>
                          <SimpleChart
                            type="bar"
                            labels={studentSummary.regionDistribution.map((r) => r.region)}
                            datasets={[{ label: "人数", data: studentSummary.regionDistribution.map((r) => r.count) }]}
                          />
                          <Space wrap style={{ marginTop: 12 }}>
                            {studentSummary.regionDistribution.flatMap((r) =>
                              r.cities.map((c) => (
                                <Tag
                                  key={c.city}
                                  color={regionCity === c.city ? "blue" : "default"}
                                  style={{ cursor: "pointer" }}
                                  onClick={() => setRegionCity(regionCity === c.city ? undefined : c.city)}
                                >
                                  {r.region}/{c.city}：{c.count}
                                </Tag>
                              )),
                            )}
                          </Space>
                        </>
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                    </Card>
                  </Col>
                  <Col span={12}>
                    <Card size="small" title="逐年趋势（就业率/升学率/平均薪资/行业 Top1）">
                      {studentSummary.yearlyTrend.length ? (
                        <>
                          <SimpleChart
                            type="line"
                            labels={studentSummary.yearlyTrend.map((t) => `${t.year}届`)}
                            datasets={[
                              { label: "就业率%", data: studentSummary.yearlyTrend.map((t) => t.employmentRate) },
                              { label: "升学率%", data: studentSummary.yearlyTrend.map((t) => t.furtherStudyRate) },
                            ]}
                          />
                          <Table
                            rowKey="year"
                            size="small"
                            style={{ marginTop: 12 }}
                            pagination={false}
                            dataSource={studentSummary.yearlyTrend}
                            columns={[
                              { title: "届", dataIndex: "year", width: 70 },
                              { title: "总数", dataIndex: "total", width: 70 },
                              { title: "就业率", width: 80, render: (_, t) => percentText(t.employmentRate) },
                              { title: "升学率", width: 80, render: (_, t) => percentText(t.furtherStudyRate) },
                              {
                                title: "平均薪资",
                                width: 110,
                                render: (_, t) => salaryText(t.avgSalaryMin, t.avgSalaryMax),
                              },
                              { title: "行业 Top1", dataIndex: "industryTop", render: (v: string | null) => v || "—" },
                            ]}
                          />
                        </>
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                    </Card>
                  </Col>
                </Row>

                {/* 学院横向对比（未指定学院筛选时输出） */}
                {!sCollege && studentSummary.collegeComparison.length > 0 && (
                  <Card size="small" title="学院横向对比">
                    <Table
                      rowKey="college"
                      size="small"
                      pagination={false}
                      dataSource={studentSummary.collegeComparison}
                      columns={[
                        { title: "学院", dataIndex: "college" },
                        { title: "总数", dataIndex: "total", width: 80 },
                        { title: "就业率", width: 90, render: (_, r) => percentText(r.employmentRate) },
                        { title: "升学率", width: 90, render: (_, r) => percentText(r.furtherStudyRate) },
                        {
                          title: "去向构成",
                          render: (_, r) => (
                            <Space size={4} wrap>
                              {Object.entries(r.destinations).map(([type, count]) => (
                                <Tag key={type}>
                                  {DESTINATION_LABELS[type] ?? type}:{count}
                                </Tag>
                              ))}
                            </Space>
                          ),
                        },
                      ]}
                    />
                  </Card>
                )}

                {/* 明细表 + 个体档案（历史记录画像） */}
                <Card size="small" title="就业记录明细">
                  <Table
                    rowKey="id"
                    size="small"
                    loading={recordsLoading}
                    columns={recordColumns}
                    dataSource={sRecords.items}
                    pagination={{
                      total: sRecords.total,
                      current: sPage,
                      pageSize: 10,
                      showSizeChanger: false,
                      showTotal: (total) => `共 ${total} 条`,
                      onChange: setSPage,
                    }}
                  />
                </Card>
              </>
            )}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <Space wrap>
              <Segmented
                value={eSource}
                onChange={(v) => setESource(v as "ALL" | "HISTORY" | "PLATFORM")}
                options={[
                  { value: "ALL", label: "全部来源" },
                  { value: "HISTORY", label: "仅历史录用" },
                  { value: "PLATFORM", label: "仅平台岗位" },
                ]}
              />
              <Input
                placeholder="行业"
                allowClear
                style={{ width: 160 }}
                value={eIndustry}
                onChange={(e) => setEIndustry(e.target.value)}
              />
              <Input
                placeholder="企业名称"
                allowClear
                style={{ width: 180 }}
                value={eEnterprise}
                onChange={(e) => setEEnterprise(e.target.value)}
              />
              <Button icon={<ReloadOutlined />} onClick={() => void loadEnterprise()}>
                刷新
              </Button>
            </Space>

            {entLoading || !entSummary ? (
              <Spin />
            ) : (
              <>
                <Row gutter={16}>
                  <Col span={4}>
                    <Card size="small">
                      <Statistic title="历史录用企业" value={entSummary.kpi.historyEmployers} />
                    </Card>
                  </Col>
                  <Col span={5}>
                    <Card size="small">
                      <Statistic title="已入驻企业" value={entSummary.kpi.settledCount} suffix="/ 平台" />
                    </Card>
                  </Col>
                  <Col span={5}>
                    <Card size="small">
                      <Statistic title="未入驻（仅历史）" value={entSummary.kpi.unsettledCount} />
                    </Card>
                  </Col>
                  <Col span={5}>
                    <Card size="small">
                      <Statistic title="在招岗位数" value={entSummary.kpi.platformJobs} />
                    </Card>
                  </Col>
                  <Col span={5}>
                    <Card size="small">
                      <Statistic title="需求人数合计" value={entSummary.kpi.totalDemand} />
                    </Card>
                  </Col>
                </Row>

                <Row gutter={16}>
                  <Col span={12}>
                    <Card size="small" title="岗位需求趋势（近 12 个月）">
                      {entSummary.demandTrend.length ? (
                        <SimpleChart
                          type="line"
                          labels={entSummary.demandTrend.map((t) => t.month)}
                          datasets={[{ label: "岗位数", data: entSummary.demandTrend.map((t) => t.count) }]}
                        />
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                    </Card>
                  </Col>
                  <Col span={12}>
                    <Card size="small" title="技能需求 Top N（平台岗位标签词频）">
                      {entSummary.skillTopN.length ? (
                        <SimpleChart
                          type="bar"
                          labels={entSummary.skillTopN.map((s) => s.name)}
                          datasets={[{ label: "出现岗位数", data: entSummary.skillTopN.map((s) => s.count) }]}
                        />
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                    </Card>
                  </Col>
                </Row>

                <Row gutter={16}>
                  <Col span={8}>
                    <Card size="small" title="行业分布">
                      {entSummary.industryDistribution.length ? (
                        <SimpleChart
                          type="bar"
                          labels={entSummary.industryDistribution.map((d) => d.name)}
                          datasets={[{ label: "岗位数", data: entSummary.industryDistribution.map((d) => d.count) }]}
                        />
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                    </Card>
                  </Col>
                  <Col span={8}>
                    <Card size="small" title="岗位方向分布">
                      {entSummary.directionDistribution.length ? (
                        <SimpleChart
                          type="doughnut"
                          labels={entSummary.directionDistribution.map((d) => d.name)}
                          datasets={[{ label: "岗位数", data: entSummary.directionDistribution.map((d) => d.count) }]}
                        />
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                    </Card>
                  </Col>
                  <Col span={8}>
                    <Card size="small" title="薪资区间分布">
                      {entSummary.salaryBuckets.length ? (
                        <SimpleChart
                          type="bar"
                          labels={entSummary.salaryBuckets.map((b) => b.label)}
                          datasets={[{ label: "岗位数", data: entSummary.salaryBuckets.map((b) => b.count) }]}
                        />
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                    </Card>
                  </Col>
                </Row>

                <Row gutter={16}>
                  <Col span={8}>
                    <Card size="small" title="学历要求分布">
                      {entSummary.educationDistribution.length ? (
                        <SimpleChart
                          type="pie"
                          labels={entSummary.educationDistribution.map((d) => d.name)}
                          datasets={[{ label: "岗位数", data: entSummary.educationDistribution.map((d) => d.count) }]}
                        />
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                    </Card>
                  </Col>
                  <Col span={8}>
                    <Card size="small" title="专业需求分布 Top10">
                      {entSummary.majorDistribution.length ? (
                        <SimpleChart
                          type="bar"
                          labels={entSummary.majorDistribution.slice(0, 10).map((d) => d.name)}
                          datasets={[{ label: "岗位数", data: entSummary.majorDistribution.slice(0, 10).map((d) => d.count) }]}
                        />
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                    </Card>
                  </Col>
                  <Col span={8}>
                    <Card size="small" title="企业地区分布">
                      {entSummary.regionDistribution.length ? (
                        <SimpleChart
                          type="bar"
                          labels={entSummary.regionDistribution.map((r) => r.region)}
                          datasets={[{ label: "岗位数", data: entSummary.regionDistribution.map((r) => r.count) }]}
                        />
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                    </Card>
                  </Col>
                </Row>

                <Card size="small" title="企业清单（历史录用 × 在招岗位 双视角）">
                  <Table
                    rowKey="name"
                    size="small"
                    columns={companyColumns}
                    dataSource={entSummary.companies}
                    pagination={{ pageSize: 10, showSizeChanger: false }}
                  />
                </Card>
              </>
            )}
          </div>
        )}
      </Card>

      {/* P41a 历史记录个体画像抽屉 */}
      <Modal
        title="个体就业档案"
        open={profileOpen}
        footer={null}
        width={640}
        onCancel={() => setProfileOpen(false)}
      >
        {recordProfile ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="毕业年份">{recordProfile.record.graduationYear}</Descriptions.Item>
              <Descriptions.Item label="学历">{recordProfile.education.degreeLabel}</Descriptions.Item>
              <Descriptions.Item label="学号">{recordProfile.record.studentNo}</Descriptions.Item>
              <Descriptions.Item label="姓名">{recordProfile.record.name}</Descriptions.Item>
              <Descriptions.Item label="学院">{recordProfile.record.college ?? "—"}</Descriptions.Item>
              <Descriptions.Item label="专业">{recordProfile.record.major}</Descriptions.Item>
              <Descriptions.Item label="去向">
                {DESTINATION_LABELS[recordProfile.record.destinationType] ?? recordProfile.record.destinationType}
              </Descriptions.Item>
              <Descriptions.Item label="薪资">
                {salaryText(recordProfile.record.salaryMin, recordProfile.record.salaryMax)}
              </Descriptions.Item>
              <Descriptions.Item label="单位" span={2}>
                {[recordProfile.record.employer, recordProfile.record.jobTitle].filter(Boolean).join(" · ") || "—"}
              </Descriptions.Item>
              <Descriptions.Item label="城市/行业" span={2}>
                {[recordProfile.record.city, recordProfile.record.industry].filter(Boolean).join(" · ") || "—"}
              </Descriptions.Item>
            </Descriptions>
            <Card size="small" title={`同专业同届对比（${recordProfile.peer.peerMajor} · ${recordProfile.peer.peerYear} 届，共 ${recordProfile.peer.peerTotal} 人）`}>
              <SimpleChart
                type="doughnut"
                labels={recordProfile.peer.destinationDistribution.map((d) => d.name)}
                datasets={[{ label: "人数", data: recordProfile.peer.destinationDistribution.map((d) => d.count) }]}
                height={200}
              />
              <div style={{ marginTop: 8 }}>
                <Text type="secondary">
                  同届平均薪资：{salaryText(recordProfile.peer.avgSalaryMin, recordProfile.peer.avgSalaryMax)}
                </Text>
              </div>
            </Card>
          </div>
        ) : (
          <Spin />
        )}
      </Modal>

      {/* P42a 企业档案抽屉 */}
      {companyProfileName && (
        <LazyCompanyProfileDrawer name={companyProfileName} onClose={() => setCompanyProfileName(null)} />
      )}
    </div>
  );
}

/** 惰性加载企业档案抽屉（避免默认打包两套分析逻辑） */
function LazyCompanyProfileDrawer({ name, onClose }: { name: string; onClose: () => void }) {
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<CompanyProfile | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await fetchCompanyProfile(name);
        if (!cancelled) setProfile(data);
      } catch {
        // 拦截器提示
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [name]);

  return (
    <Drawer title={`企业档案：${name}`} width={680} open onClose={onClose}>
      {loading || !profile ? (
        <Spin />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <Descriptions size="small" column={2} bordered>
            <Descriptions.Item label="入驻状态">
              {profile.settled ? <Tag color="green">已入驻</Tag> : <Tag>未入驻</Tag>}
            </Descriptions.Item>
            <Descriptions.Item label="行业">{profile.industry ?? "—"}</Descriptions.Item>
            <Descriptions.Item label="规模">{profile.scale ?? "—"}</Descriptions.Item>
            <Descriptions.Item label="入驻时间">{profile.joinedAt?.slice(0, 10) ?? "—"}</Descriptions.Item>
          </Descriptions>
          <Card size="small" title={`历史录用趋势（共 ${profile.history.total} 人）`}>
            {profile.history.trend.length ? (
              <SimpleChart
                type="line"
                labels={profile.history.trend.map((t) => `${t.year}届`)}
                datasets={[{ label: "录用人数", data: profile.history.trend.map((t) => t.count) }]}
                height={200}
              />
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
            )}
          </Card>
          {profile.platform ? (
            <Card size="small" title={`在招需求（${profile.platform.publishedJobs} 个在招岗位）`}>
              <Text>
                薪资范围：{salaryText(profile.platform.salaryMin, profile.platform.salaryMax)}；岗位方向：
                {profile.platform.directions.map((d) => `${d.name}×${d.count}`).join("、") || "—"}
              </Text>
            </Card>
          ) : (
            <Card size="small">
              <Text type="secondary">该企业未入驻平台，仅展示历史录用数据。</Text>
            </Card>
          )}
        </div>
      )}
    </Drawer>
  );
}
