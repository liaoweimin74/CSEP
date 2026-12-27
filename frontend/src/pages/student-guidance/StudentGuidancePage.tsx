import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Empty,
  Progress,
  Row,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from "antd";
import {
  BulbOutlined,
  CopyOutlined,
  DownloadOutlined,
  FileTextOutlined,
  MessageOutlined,
  ReloadOutlined,
  SolutionOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import { api, silentConfig } from "../../api/client";
import {
  EDUCATION_LEVEL_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  formatSalary,
  sourceTagColor,
  type EducationLevel,
  type EmploymentType,
  type JobSourceType,
} from "../../api/job";
import { MATCH_DIMENSIONS_META } from "../../api/match";
import {
  GUIDANCE_BLOCKS,
  buildGuidanceText,
  type GuidanceBlockKey,
  type GuidanceDetail,
  type GuidanceJobList,
} from "../../api/guidance";

const { Paragraph, Text, Title } = Typography;

const BLOCK_ICONS: Record<GuidanceBlockKey, ReactNode> = {
  matchReason: <BulbOutlined />,
  resumeSuggestions: <FileTextOutlined />,
  applicationPitch: <MessageOutlined />,
  interviewPoints: <SolutionOutlined />,
};

function matchScoreColor(score: number): string {
  if (score >= 80) return "#0369a1";
  if (score >= 60) return "#0ea5e9";
  return "#94a3b8";
}

/** P15 求职指导（对应原型 #page-student-guidance；F2-11 / F7-01~04） */
export function StudentGuidancePage() {
  const { message } = App.useApp();
  const [jobs, setJobs] = useState<GuidanceJobList>({ total: 0, items: [] });
  const [jobsLoading, setJobsLoading] = useState(false);
  const [detail, setDetail] = useState<GuidanceDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedJobId = searchParams.get("jobId");

  const loadJobs = useCallback(async () => {
    setJobsLoading(true);
    try {
      const { data } = await api.get<GuidanceJobList>("/students/me/guidance/jobs");
      setJobs(data);
      const nextId = selectedJobId ?? data.items[0]?.jobId;
      if (nextId && nextId !== selectedJobId) {
        const params = new URLSearchParams(searchParams);
        params.set("jobId", nextId);
        setSearchParams(params, { replace: true });
      }
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setJobsLoading(false);
    }
  }, [searchParams, selectedJobId, setSearchParams]);

  const loadDetail = useCallback(async (jobId: string, refresh = false) => {
    setDetailLoading(true);
    setDetail(null);
    try {
      const { data } = await api.get<GuidanceDetail>(
        `/students/me/guidance/jobs/${jobId}`,
        refresh ? { ...silentConfig(), params: { refresh: "true" } } : silentConfig(),
      );
      setDetail(data);
    } catch {
      // 匹配结果未生成等预期错误由页面空态承接；其他错误由拦截器提示
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadJobs();
    // 首次加载只请求一次；刷新按钮手动触发。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedJobId) {
      void loadDetail(selectedJobId);
    }
  }, [selectedJobId, loadDetail]);

  const changeJob = (jobId: string) => {
    const params = new URLSearchParams(searchParams);
    params.set("jobId", jobId);
    setSearchParams(params, { replace: true });
  };

  const copyText = async (text: string, title: string) => {
    try {
      await navigator.clipboard.writeText(text);
      void message.success(`${title}已复制`);
    } catch {
      void message.warning("浏览器未授权剪贴板，请手动选择文本复制");
    }
  };

  const exportGuidance = () => {
    if (!detail) return;
    const blob = new Blob([buildGuidanceText(detail)], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `求职指导-${detail.job.title}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    void message.success("指导内容已导出");
  };

  const selectedJob = jobs.items.find((item) => item.jobId === selectedJobId);
  const dimensionLabels = new Map<string, string>(MATCH_DIMENSIONS_META.map(({ key, label }) => [key, label]));
  const blockText = (key: GuidanceBlockKey) => {
    if (!detail) return "";
    return (detail[key] as string[]).map((item) => `· ${item}`).join("\n");
  };

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 16,
          marginBottom: 16,
        }}
      >
        <div>
          <Title level={4} style={{ marginBottom: 4 }}>
            求职指导
          </Title>
          <Text type="secondary">基于简历、目标岗位与匹配明细生成个性化建议</Text>
        </div>
        <Space>
          <Button
            icon={<ReloadOutlined />}
            loading={jobsLoading}
            onClick={() => void loadJobs()}
          >
            刷新岗位
          </Button>
          {detail?.source === "AI" && (
            <Button
              icon={<ThunderboltOutlined />}
              loading={detailLoading}
              onClick={() => selectedJobId && void loadDetail(selectedJobId, true)}
            >
              重新生成
            </Button>
          )}
          <Button icon={<CopyOutlined />} disabled={!detail} onClick={() => void copyText(buildGuidanceText(detail!), "全部指导")}>
            复制全部
          </Button>
          <Button type="primary" icon={<DownloadOutlined />} disabled={!detail} onClick={exportGuidance}>
            导出
          </Button>
        </Space>
      </div>

      <Alert
        type={detail?.source === "AI" ? "success" : "info"}
        showIcon
        style={{ marginBottom: 16 }}
        message={
          detail?.source === "AI"
            ? "本指导由 AI 基于你的简历、目标岗位与匹配明细生成；简历或匹配结果变化后会自动重新生成。"
            : "当前 AI 生成暂不可用（未配置或调用失败），以下为规则模板生成的指导，内容随岗位与简历变化。"
        }
      />

      <Card style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
          <Text type="secondary">选择岗位：</Text>
          <Select
            style={{ minWidth: 320 }}
            loading={jobsLoading}
            placeholder="请选择推荐岗位"
            value={selectedJobId}
            onChange={changeJob}
            options={jobs.items.map((item) => ({
              value: item.jobId,
              label: `${item.job.title} · ${item.job.companyName}`,
            }))}
          />
          {selectedJob && (
            <Tag color={sourceTagColor(selectedJob.job.source.type as JobSourceType)} style={{ marginInlineEnd: 0 }}>
              {selectedJob.job.source.label}
            </Tag>
          )}
        </div>
      </Card>

      <Spin spinning={detailLoading || (Boolean(selectedJobId) && !detail)}>
        {!detail ? (
          <Card>
            <Empty description={selectedJobId ? "该岗位暂无匹配结果或指导内容" : "暂无推荐岗位，请先完善简历并开启匹配"} />
          </Card>
        ) : (
          <>
            <Card style={{ marginBottom: 16 }}>
              <Row gutter={[24, 16]} align="middle">
                <Col xs={24} md={16}>
                  <div style={{ fontSize: 18, fontWeight: 600 }}>{detail.job.title}</div>
                  <Text type="secondary">{detail.job.companyName}</Text>
                  <div
                    style={{
                      display: "flex",
                      gap: 16,
                      marginTop: 8,
                      color: "#64748b",
                      fontSize: 12,
                      flexWrap: "wrap",
                    }}
                  >
                    <span style={{ color: "#0369a1", fontWeight: 600 }}>
                      {formatSalary(detail.job.salaryMin, detail.job.salaryMax)}
                    </span>
                    <span>{detail.job.location}</span>
                    <span>{EMPLOYMENT_TYPE_LABELS[detail.job.employmentType as EmploymentType]}</span>
                    <span>{EDUCATION_LEVEL_LABELS[detail.job.educationRequirement as EducationLevel]}</span>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
                    {detail.job.skillTags.map((tag) => (
                      <Tag key={tag} style={{ marginInlineEnd: 0 }}>
                        {tag}
                      </Tag>
                    ))}
                  </div>
                </Col>
                <Col xs={24} md={8}>
                  <div style={{ textAlign: "center" }}>
                    <Progress
                      type="dashboard"
                      percent={Math.round(detail.match.matchScore)}
                      strokeColor={matchScoreColor(detail.match.matchScore)}
                      format={(p) => (
                        <span style={{ fontSize: 18, fontWeight: 600, color: matchScoreColor(p ?? 0) }}>
                          {p}%
                        </span>
                      )}
                    />
                    <div style={{ marginTop: 8 }}>
                      <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                        {detail.source === "RULE_TEMPLATE" ? "规则模板" : "AI 生成"}
                      </Tag>
                    </div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      更新于 {new Date(detail.match.computedAt).toLocaleString()}
                    </Text>
                  </div>
                </Col>
              </Row>
            </Card>

            <Row gutter={[16, 16]}>
              {GUIDANCE_BLOCKS.map((block) => (
                <Col key={block.key} xs={24} lg={12}>
                  <Card
                    title={
                      <Space>
                        {BLOCK_ICONS[block.key]}
                        <span>{block.title}</span>
                      </Space>
                    }
                    extra={
                      <Button
                        size="small"
                        type="text"
                        icon={<CopyOutlined />}
                        onClick={() => void copyText(blockText(block.key), block.title)}
                      >
                        复制
                      </Button>
                    }
                  >
                    <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
                      {(detail[block.key] as string[]).map((item, index) => (
                        <li key={`${block.key}-${index}`}>{item}</li>
                      ))}
                    </ul>
                  </Card>
                </Col>
              ))}
            </Row>

            <Card style={{ marginTop: 16 }} title="匹配明细">
              <Paragraph style={{ marginBottom: 12 }}>{detail.match.reason}</Paragraph>
              <Row gutter={[12, 12]}>
                {Object.entries(detail.match.dimensions).map(([key, item]) => (
                  <Col key={key} xs={12} md={8} lg={4}>
                    <div style={{ fontSize: 12, color: "#64748b" }}>{dimensionLabels.get(key) ?? key}</div>
                    <Progress
                      percent={Math.round(item.score)}
                      size={["100%", 6] as never}
                      strokeColor={matchScoreColor(item.score)}
                    />
                  </Col>
                ))}
              </Row>
            </Card>
          </>
        )}
      </Spin>
    </div>
  );
}





