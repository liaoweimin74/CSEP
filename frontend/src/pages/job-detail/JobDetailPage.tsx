import { useCallback, useEffect, useState } from "react";
import {
  App,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Modal,
  Result,
  Space,
  Spin,
  Tag,
  Typography,
} from "antd";
import { ArrowLeftOutlined, LinkOutlined, SendOutlined } from "@ant-design/icons";
import { useNavigate, useParams } from "react-router-dom";
import { api, silentConfig } from "../../api/client";
import { applicationApi } from "../../api/application";
import {
  APPLICATION_STATUS_META,
  applicationStatusLabel,
  type ApplicationByJobState,
} from "../../api/application";
import type { JobPublicDetail } from "../../api/job";
import {
  EDUCATION_LEVEL_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  formatSalary,
  sourceTagColor,
} from "../../api/job";
import type { MatchDetailResponse } from "../../api/match";
import { MatchAnalysisPanel } from "../../components/match/MatchAnalysisPanel";
import { resumeApi, type ResumeAttachmentMeta } from "../../pages/student-resume/resume.api";
import { useAuthStore } from "../../stores/auth";

const { Text } = Typography;

/**
 * P14 岗位详情页（对应原型 #page-job-detail，T10；F4-03 岗位详情 / F4-04 来源标识）：
 * - 公开路由（/jobs/:id），学生推荐列表（P13）与岗位库（P30）点击卡片进入；
 * - 展示完整结构化字段：岗位名称、企业、薪资、地点、学历/专业、工作性质、
 *   招聘人数、技能标签、职责要求全文、截止/发布时间；
 * - 来源标签：手工发布（绿）/ 抓取·源名（蓝），抓取岗位附来源链接；
 * - 仅「已发布」岗位可见，过期/下架/草稿/驳回返回 404（后端保证）。
 *
 * T14 接入：登录学生并排展示「匹配分析」卡片（GET /match/me/jobs/:jobId）——
 * 匹配度环 + 6 维得分明细 + 匹配理由（F6-4 可解释性）；结果未生成时展示占位提示。
 *
 * T15 接入：登录学生展示「一键投递」（F2-5，携带结构化简历快照 + 可选附件）——
 * 同岗位进行中的投递展示当前状态（禁重复投递），已撤销/已拒绝可重新投递；
 * 投递成功通知企业，进度在「投递管理」（P16）跟踪。求职指导由 T20 接入本页。
 */
export function JobDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const { message } = App.useApp();
  const [detail, setDetail] = useState<JobPublicDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [matchDetail, setMatchDetail] = useState<MatchDetailResponse | null>(null);
  const [matchState, setMatchState] = useState<"idle" | "loading" | "ok" | "none" | "disabled">("idle");

  // T15：一键投递（学生）
  const [applyState, setApplyState] = useState<ApplicationByJobState | null>(null);
  const [applyModalOpen, setApplyModalOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [attachmentMeta, setAttachmentMeta] = useState<ResumeAttachmentMeta | null>(null);
  const [useAttachment, setUseAttachment] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setMissing(false);
    api
      .get<JobPublicDetail>(`/jobs/${id}`)
      .then(({ data }) => {
        if (!cancelled) setDetail(data);
      })
      .catch(() => {
        // 404/网络错误：展示不可见状态；错误提示由拦截器统一弹出
        if (!cancelled) setMissing(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  // T14：学生视角拉取本人 × 该岗位的匹配明细（未生成/未授权时静默降级为占位提示）
  const role = user?.role;
  useEffect(() => {
    if (role !== "STUDENT" || !id) {
      setMatchState("idle");
      setMatchDetail(null);
      return;
    }
    let cancelled = false;
    setMatchState("loading");
    api
      .get<MatchDetailResponse>(`/match/me/jobs/${id}`, silentConfig())
      .then(({ data }) => {
        if (!cancelled) {
          setMatchDetail(data);
          setMatchState("ok");
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        // T17 API-7：匹配开关未开启时后端 404「匹配未开启，暂不提供匹配分析」——展示开启引导而非通用占位
        const status = (err as { response?: { status?: number; data?: { message?: unknown } } }).response;
        const msg = status?.data?.message;
        if (
          status?.status === 404 &&
          (typeof msg === "string" ? msg : Array.isArray(msg) ? msg.join("") : "").includes("匹配未开启")
        ) {
          setMatchState("disabled");
        } else {
          setMatchState("none");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [id, role]);

  // T15：学生视角拉取本岗位当前投递状态（一键投递按钮态）
  useEffect(() => {
    if (role !== "STUDENT" || !id) {
      setApplyState(null);
      return;
    }
    let cancelled = false;
    applicationApi
      .byJob(id)
      .then(({ data }) => {
        if (!cancelled) setApplyState(data);
      })
      .catch(() => {
        if (!cancelled) setApplyState(null);
      });
    return () => {
      cancelled = true;
    };
  }, [id, role]);

  /** 打开投递确认弹窗：读取当前简历绑定的附件（用于「携带附件简历」选项） */
  const openApplyModal = useCallback(async () => {
    setApplyModalOpen(true);
    try {
      const { data: resume } = await resumeApi.get();
      setAttachmentMeta(resume.resumeAttachment);
      setUseAttachment(Boolean(resume.resumeAttachment));
    } catch {
      setAttachmentMeta(null);
      setUseAttachment(false);
    }
  }, []);

  const submitApply = async () => {
    if (!id) return;
    setApplying(true);
    try {
      const { data: res } = await applicationApi.apply({
        jobId: id,
        attachment:
          useAttachment && attachmentMeta
            ? {
                objectKey: attachmentMeta.objectKey,
                fileName: attachmentMeta.fileName,
                mimeType: attachmentMeta.mimeType,
                size: attachmentMeta.size,
              }
            : undefined,
      });
      setApplyState({
        applied: true,
        status: res.status,
        applicationId: res.id,
        createdAt: new Date().toISOString(),
        canReapply: false,
      });
      setApplyModalOpen(false);
      void message.success("投递成功，已通知企业；可在「投递管理」跟踪进度");
    } catch {
      // 错误提示由 axios 拦截器统一弹出（重复投递 409 等）
    } finally {
      setApplying(false);
    }
  };

  if (loading) {
    return (
      <div style={{ display: "flex", justifyContent: "center", padding: 64 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (missing || !detail) {
    return (
      <Result
        status="404"
        title="岗位不存在或已下架"
        subTitle="岗位可能已过期、下架或尚未通过审核"
        extra={
          <Button type="primary" onClick={() => navigate("/jobs")}>
            返回岗位库
          </Button>
        }
      />
    );
  }

  const sourceLabel =
    detail.sourceType === "MANUAL" ? "手工发布" : `抓取 · ${detail.sourceName ?? "互联网抓取"}`;

  const applyAction =
    role === "STUDENT" && applyState ? (
      applyState.applied ? (
        <Space size={8} wrap>
          <Tag color={APPLICATION_STATUS_META[applyState.status!].color} style={{ marginInlineEnd: 0 }}>
            已投递 · {applicationStatusLabel(applyState.status!)}
          </Tag>
          <Button onClick={() => navigate("/student/applications")}>查看投递进度</Button>
        </Space>
      ) : (
        <Button
          type="primary"
          icon={<SendOutlined />}
          onClick={() => void openApplyModal()}
        >
          {applyState.canReapply ? "重新投递" : "一键投递"}
        </Button>
      )
    ) : null;

  const jobCard = (
    <Card
      style={{ flex: "1 1 460px", minWidth: 0 }}
      title={
        <span style={{ fontSize: 18, fontWeight: 600 }}>
          {detail.title}
          <Tag color="green" style={{ marginInlineStart: 12 }}>
            在招
          </Tag>
        </span>
      }
      extra={applyAction}
    >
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
          <div style={{ fontWeight: 600, fontSize: 15 }}>{detail.companyName}</div>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {detail.city ?? detail.location}
          </Text>
        </div>
        <div style={{ color: "#dc2626", fontWeight: 600, fontSize: 20 }}>
          {formatSalary(detail.salaryMin, detail.salaryMax)}
        </div>
      </div>

      <Descriptions column={2} size="small" bordered style={{ marginBottom: 16 }}>
        <Descriptions.Item label="工作性质">
          {EMPLOYMENT_TYPE_LABELS[detail.employmentType]}
        </Descriptions.Item>
        <Descriptions.Item label="学历要求">
          {EDUCATION_LEVEL_LABELS[detail.educationRequirement]}
        </Descriptions.Item>
        <Descriptions.Item label="专业要求">{detail.majorRequirement ?? "不限"}</Descriptions.Item>
        <Descriptions.Item label="招聘人数">{detail.headcount ?? "-"}</Descriptions.Item>
        <Descriptions.Item label="工作地点" span={2}>
          {detail.location}
        </Descriptions.Item>
        <Descriptions.Item label="发布时间">
          {detail.publishedAt ? detail.publishedAt.slice(0, 10) : "-"}
        </Descriptions.Item>
        <Descriptions.Item label="截止时间">
          {detail.deadline ? detail.deadline.slice(0, 10) : "长期有效"}
        </Descriptions.Item>
      </Descriptions>

      <div style={{ marginBottom: 16 }}>
        <Text strong style={{ display: "block", marginBottom: 8 }}>
          职责要求
        </Text>
        <div style={{ whiteSpace: "pre-wrap", color: "#334155", lineHeight: 1.8 }}>
          {detail.description}
        </div>
      </div>

      <div>
        <Text strong style={{ display: "block", marginBottom: 8 }}>
          技能标签
        </Text>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {detail.skillTags.length > 0 ? (
            detail.skillTags.map((t) => (
              <Tag key={t} color="blue" style={{ marginInlineEnd: 0 }}>
                {t}
              </Tag>
            ))
          ) : (
            <Text type="secondary">未填写</Text>
          )}
        </div>
      </div>

      {detail.sourceUrl && (
        <div style={{ marginTop: 16 }}>
          <Space>
            <Text type="secondary" style={{ fontSize: 12 }}>
              来源链接：
            </Text>
            <Button type="link" size="small" icon={<LinkOutlined />} href={detail.sourceUrl} target="_blank">
              {detail.sourceUrl}
            </Button>
          </Space>
        </div>
      )}
    </Card>
  );

  const matchCard =
    role === "STUDENT" ? (
      <Card title="匹配分析" style={{ flex: "1 1 460px", minWidth: 0 }}>
        {matchState === "loading" && (
          <div style={{ display: "flex", justifyContent: "center", padding: 48 }}>
            <Spin />
          </div>
        )}
        {matchState === "none" && (
          <div style={{ padding: "24px 0" }}>
            <Text type="secondary" style={{ display: "block", marginBottom: 8 }}>
              暂无匹配结果
            </Text>
            <Text type="secondary" style={{ fontSize: 12, display: "block" }}>
              匹配结果由引擎异步计算：完善简历并将隐私档位设为「对企业可见」后自动生成；当前岗位信息变化后也会实时重算。
            </Text>
          </div>
        )}
        {matchState === "disabled" && (
          <div style={{ padding: "24px 0" }}>
            <Text type="secondary" style={{ display: "block", marginBottom: 8 }}>
              匹配未开启，暂不提供匹配分析
            </Text>
            <Text type="secondary" style={{ fontSize: 12, display: "block" }}>
              进入毕业学年自动开启，可手动提前开启；可在「隐私设置」中开启企业双向匹配后查看本岗位的匹配度与六维分析。
            </Text>
            <Button
              type="primary"
              size="small"
              style={{ marginTop: 12 }}
              onClick={() => navigate("/student/privacy")}
            >
              前往开启
            </Button>
          </div>
        )}
        {matchState === "ok" && matchDetail && <MatchAnalysisPanel detail={matchDetail} />}
      </Card>
    ) : null;

  return (
    <div style={{ maxWidth: 960, margin: "0 auto", display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <Button icon={<ArrowLeftOutlined />} onClick={() => navigate(-1)}>
          返回
        </Button>
        <Tag color={sourceTagColor(detail.sourceType)} style={{ marginInlineEnd: 0 }}>
          {sourceLabel}
        </Tag>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }}>
        {jobCard}
        {matchCard}
      </div>

      {/* T15 一键投递确认弹窗（F2-5：携带结构化简历 + 可选附件简历） */}
      <Modal
        open={applyModalOpen}
        title="一键投递"
        okText="确认投递"
        cancelText="取消"
        confirmLoading={applying}
        onOk={() => void submitApply()}
        onCancel={() => setApplyModalOpen(false)}
        destroyOnClose
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div>
            <Text strong>投递岗位：{detail.title}</Text>
            <div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {detail.companyName} · {detail.city ?? detail.location}
              </Text>
            </div>
          </div>
          <div>
            <Text>将随投递提交你的结构化简历（快照）</Text>
            <div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                企业看到的是投递时刻的简历内容；之后更新简历不影响已提交的投递。
              </Text>
            </div>
          </div>
          {applyState?.canReapply && (
            <div>
              <Text type="warning" style={{ fontSize: 12 }}>
                你此前投递过该岗位（状态：{applicationStatusLabel(applyState.status ?? "SUBMITTED")}），本次将重新投递。
              </Text>
            </div>
          )}
          <div>
            {attachmentMeta ? (
              <Checkbox
                checked={useAttachment}
                onChange={(e) => setUseAttachment(e.target.checked)}
              >
                携带附件简历（{attachmentMeta.fileName}）
              </Checkbox>
            ) : (
              <Text type="secondary" style={{ fontSize: 12 }}>
                尚未上传附件简历（可在「简历编辑 → 附件简历」上传，作为结构化简历的补充）
              </Text>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
