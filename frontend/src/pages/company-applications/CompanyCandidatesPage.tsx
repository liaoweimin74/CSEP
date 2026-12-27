import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  App,
  Avatar,
  Button,
  Card,
  Descriptions,
  Empty,
  Input,
  Modal,
  Pagination,
  Select,
  Space,
  Spin,
  Tabs,
  Tag,
  Typography,
} from "antd";
import { ReloadOutlined, SendOutlined } from "@ant-design/icons";
import { api } from "../../api/client";
import type { JobOwnList, JobOwnItem } from "../../api/job";
import { formatSalary } from "../../api/job";
import { applicationApi } from "../../api/application";
import {
  APPLICATION_STATUS_META,
  ENTERPRISE_GROUP_STATUS,
  ENTERPRISE_GROUP_TABS,
  applicationStatusLabel,
  isActiveApplication,
  type EnterpriseApplicationDetail,
  type EnterpriseApplicationItem,
  type EnterpriseApplicationList,
  type EnterpriseTargetStatus,
} from "../../api/application";

const { Text, Title } = Typography;
const { TextArea } = Input;

const PAGE_SIZE = 8;

/** 状态操作按钮配置（P25：面试邀约 / 录用 / 拒绝） */
const STATUS_ACTIONS: Array<{
  status: EnterpriseTargetStatus;
  label: string;
  type: "primary" | "default";
  danger: boolean;
  placeholder: string;
}> = [
  {
    status: "INTERVIEW_INVITED",
    label: "面试邀约",
    type: "primary",
    danger: false,
    placeholder: "填写面试时间、地点或形式（选填，将随通知发送给学生）",
  },
  {
    status: "OFFERED",
    label: "录用",
    type: "primary",
    danger: false,
    placeholder: "填写录用说明（选填，将随通知发送给学生）",
  },
  {
    status: "REJECTED",
    label: "拒绝",
    type: "default",
    danger: true,
    placeholder: "填写拒绝理由（选填，将随通知发送给学生）",
  },
];

/** 当前状态下企业可执行的操作（按状态机） */
function availableActions(status: string): EnterpriseTargetStatus[] {
  switch (status) {
    case "SUBMITTED":
    case "VIEWED":
      return ["INTERVIEW_INVITED", "OFFERED", "REJECTED"];
    case "INTERVIEW_INVITED":
      return ["OFFERED", "REJECTED"];
    case "OFFERED":
      return ["REJECTED"];
    default:
      return [];
  }
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  return value.slice(0, 19).replace("T", " ");
}

function formatPeriod(value: string | null | undefined): string {
  if (!value) return "-";
  return value.slice(0, 10);
}

/**
 * P25 候选人管理（对应原型 #page-company-candidates，T15；F3-4 候选人管理）：
 * - 左侧：本企业岗位投递列表（岗位/状态分组/关键字筛选），全部/待处理/面试中/已录用/已拒绝分组；
 * - 右侧：候选人详情——学生简历（技能/项目/教育经历/求职意向/简介）、投递附件下载、
 *   状态时间线、候选人备注（仅企业可见）、面试邀约/录用/拒绝操作；
 * - 首次打开详情自动标记「已查看」并通知学生（后端实现）；
 * - 状态变更按状态机校验（后端），变更后站内通知学生。
 */
export function CompanyCandidatesPage() {
  const { message } = App.useApp();

  // 本企业岗位（筛选下拉）
  const [jobs, setJobs] = useState<JobOwnItem[]>([]);
  const [jobsLoading, setJobsLoading] = useState(true);
  const [jobIdFilter, setJobIdFilter] = useState<string | undefined>(undefined);

  // 列表
  const [group, setGroup] = useState<"ALL" | keyof typeof ENTERPRISE_GROUP_STATUS>("ALL");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [list, setList] = useState<EnterpriseApplicationList>({
    total: 0,
    page: 1,
    pageSize: PAGE_SIZE,
    items: [],
  });
  const [listLoading, setListLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // 详情
  const [detail, setDetail] = useState<EnterpriseApplicationDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [note, setNote] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);
  const [actionModal, setActionModal] = useState<{ status: EnterpriseTargetStatus } | null>(null);
  const [actionNote, setActionNote] = useState("");
  const [actionSubmitting, setActionSubmitting] = useState(false);

  const loadJobs = useCallback(async () => {
    setJobsLoading(true);
    try {
      const { data: res } = await api.get<JobOwnList>("/jobs/mine", {
        params: { page: 1, pageSize: 50 },
      });
      setJobs(res.items);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setJobsLoading(false);
    }
  }, []);

  const loadList = useCallback(async () => {
    setListLoading(true);
    try {
      const params: Record<string, string | number> = { page, pageSize: PAGE_SIZE };
      if (jobIdFilter) params.jobId = jobIdFilter;
      if (group !== "ALL") params.status = ENTERPRISE_GROUP_STATUS[group];
      if (keyword.trim()) params.keyword = keyword.trim();
      const { data: res } = await applicationApi.enterpriseList(params);
      setList(res);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setListLoading(false);
    }
  }, [group, jobIdFilter, keyword, page]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const openDetail = useCallback(async (id: string) => {
    setSelectedId(id);
    setDetailLoading(true);
    setNote("");
    try {
      const { data: res } = await applicationApi.enterpriseDetail(id);
      setDetail(res);
      setNote(res.employerNote ?? "");
    } catch {
      setSelectedId(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const saveNote = async () => {
    if (!detail) return;
    setNoteSaving(true);
    try {
      const { data: res } = await applicationApi.updateNote(detail.id, note);
      setDetail((d) => (d ? { ...d, employerNote: res.employerNote } : d));
      void message.success("备注已保存");
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setNoteSaving(false);
    }
  };

  const submitStatus = async () => {
    if (!detail || !actionModal) return;
    setActionSubmitting(true);
    try {
      await applicationApi.changeStatus(detail.id, actionModal.status, actionNote.trim() || undefined);
      void message.success(
        `已${actionModal.status === "INTERVIEW_INVITED" ? "发送面试邀约" : APPLICATION_STATUS_META[actionModal.status].label}`,
      );
      setActionModal(null);
      setActionNote("");
      await openDetail(detail.id);
      await loadList();
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setActionSubmitting(false);
    }
  };

  const renderDetail = () => {
    if (detailLoading) {
      return (
        <div style={{ display: "flex", justifyContent: "center", padding: 64 }}>
          <Spin />
        </div>
      );
    }
    if (!detail) {
      return (
        <Empty
          description="选择左侧投递查看候选人详情"
          style={{ paddingTop: 64 }}
        />
      );
    }
    const { student, job } = detail;
    const actions = availableActions(detail.status);
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <Avatar size={48} style={{ background: "#0369a1", fontSize: 18 }}>
            {student.name.slice(0, 1)}
          </Avatar>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: 16, fontWeight: 600 }}>{student.name}</span>
              <Tag color={APPLICATION_STATUS_META[detail.status].color} style={{ marginInlineEnd: 0 }}>
                {APPLICATION_STATUS_META[detail.status].label}
              </Tag>
              {detail.matchScoreSnapshot != null && (
                <b style={{ color: "#0369a1" }}>匹配度 {Math.round(detail.matchScoreSnapshot)}%</b>
              )}
            </div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {student.school} · {student.major} · {student.graduationYear}届 · 学号 {student.studentNo}
            </Text>
          </div>
        </div>

        <Alert
          type="info"
          showIcon={false}
          message={
            <span>
              投递岗位「{job.title}」 ·{" "}
              {isActiveApplication(detail.status)
                ? "进行中，可推进招聘流程"
                : "该投递已结束（终态），仅供查阅"}
            </span>
          }
        />

        <Card size="small" title="候选人简历">
          <Descriptions column={2} size="small">
            <Descriptions.Item label="学历">
              {student.degree === "BACHELOR" ? "本科" : student.degree}
            </Descriptions.Item>
            <Descriptions.Item label="毕业年份">{student.graduationYear}</Descriptions.Item>
            {student.summary && (
              <Descriptions.Item label="个人简介" span={2}>
                {student.summary}
              </Descriptions.Item>
            )}
            <Descriptions.Item label="求职意向" span={2}>
              {student.intention.expectedJobDirection ?? "-"} ·{" "}
              {student.intention.expectedCities.length > 0
                ? student.intention.expectedCities.join("、")
                : "-"}{" "}
              · 期望薪资{" "}
              {formatSalary(student.intention.expectedSalaryMin, student.intention.expectedSalaryMax)}
            </Descriptions.Item>
          </Descriptions>

          <div style={{ marginTop: 12 }}>
            <Text strong style={{ display: "block", marginBottom: 6 }}>
              技能标签
            </Text>
            {student.skills.length > 0 ? (
              <Space size={4} wrap>
                {student.skills.map((s) => (
                  <Tag key={s.name} color="blue" style={{ marginInlineEnd: 0 }}>
                    {s.name}
                  </Tag>
                ))}
              </Space>
            ) : (
              <Text type="secondary">未填写</Text>
            )}
          </div>

          <div style={{ marginTop: 12 }}>
            <Text strong style={{ display: "block", marginBottom: 6 }}>
              教育经历
            </Text>
            {student.educationExperiences.length > 0 ? (
              student.educationExperiences.map((e, i) => (
                <div key={i}>
                  {e.school} · {e.major} · {e.degree}（{formatPeriod(e.startDate)} ~{" "}
                  {formatPeriod(e.endDate)}）
                </div>
              ))
            ) : (
              <Text type="secondary">未填写</Text>
            )}
          </div>

          <div style={{ marginTop: 12 }}>
            <Text strong style={{ display: "block", marginBottom: 6 }}>
              项目/实习
            </Text>
            {student.projects.length > 0 ? (
              student.projects.map((p, i) => (
                <div key={i} style={{ marginBottom: 6 }}>
                  <b>{p.name}</b>（{p.role}，{formatPeriod(p.startDate)} ~ {formatPeriod(p.endDate)}）
                  <div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {p.description}
                    </Text>
                  </div>
                </div>
              ))
            ) : (
              <Text type="secondary">未填写</Text>
            )}
          </div>

          {student.portfolioLinks.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <Text strong style={{ display: "block", marginBottom: 6 }}>
                作品链接
              </Text>
              {student.portfolioLinks.map((l) => (
                <Button key={l.url} type="link" size="small" href={l.url} target="_blank" style={{ paddingInline: 0 }}>
                  {l.name}
                </Button>
              ))}
            </div>
          )}

          <div style={{ marginTop: 12 }}>
            <Text strong style={{ display: "block", marginBottom: 6 }}>
              随投递提交的附件简历
            </Text>
            {detail.attachment ? (
              <Button
                size="small"
                type="link"
                style={{ paddingInline: 0 }}
                disabled={!detail.attachment.url}
                onClick={() => detail.attachment?.url && window.open(detail.attachment.url, "_blank")}
              >
                {detail.attachment.fileName}（下载）
              </Button>
            ) : (
              <Text type="secondary">未携带附件</Text>
            )}
          </div>
        </Card>

        <Card size="small" title="状态时间线">
          <Space direction="vertical" size={4} style={{ width: "100%" }}>
            {detail.statusHistory.map((e, i) => (
              <div key={i} style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                <Tag color={APPLICATION_STATUS_META[e.status]?.color} style={{ marginInlineEnd: 0 }}>
                  {applicationStatusLabel(e.status)}
                </Tag>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {formatDateTime(e.at)}
                  {e.note ? ` · ${e.note}` : ""}
                </Text>
              </div>
            ))}
          </Space>
        </Card>

        <Card size="small" title="候选人备注（仅企业可见）">
          <TextArea
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="添加面试评价或备注"
            maxLength={1000}
            showCount
          />
          <Button
            type="primary"
            size="small"
            style={{ marginTop: 8 }}
            loading={noteSaving}
            onClick={() => void saveNote()}
          >
            保存备注
          </Button>
        </Card>

        <div>
          {actions.length > 0 ? (
            <Space wrap>
              {STATUS_ACTIONS.filter((a) => actions.includes(a.status)).map((a) => (
                <Button
                  key={a.status}
                  type={a.type}
                  danger={a.danger}
                  icon={a.status === "INTERVIEW_INVITED" ? <SendOutlined /> : undefined}
                  onClick={() => {
                    setActionModal({ status: a.status });
                    setActionNote("");
                  }}
                >
                  {a.label}
                </Button>
              ))}
            </Space>
          ) : (
            <Text type="secondary">当前状态无可执行的操作</Text>
          )}
        </div>
      </div>
    );
  };

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Title level={4} style={{ marginBottom: 4 }}>
          候选人管理
        </Title>
        <Text type="secondary">查看投递并推进招聘流程；状态变更将通知学生</Text>
      </div>

      <div style={{ display: "flex", gap: 16, alignItems: "stretch", flexWrap: "wrap" }}>
        {/* 左侧：投递列表 */}
        <Card
          style={{ flex: "0 1 380px", minWidth: 320 }}
          title="投递列表"
          extra={
            <Button icon={<ReloadOutlined />} size="small" onClick={() => void loadList()} />
          }
        >
          <Space direction="vertical" size={8} style={{ width: "100%" }}>
            <Select
              allowClear
              placeholder="按岗位筛选"
              style={{ width: "100%" }}
              loading={jobsLoading}
              value={jobIdFilter}
              onChange={(v) => {
                setJobIdFilter(v);
                setPage(1);
              }}
              options={jobs.map((j) => ({
                value: j.id,
                label: `${j.title}（${j.status === "PUBLISHED" ? "在招" : "已停招"}）`,
              }))}
            />
            <Input.Search
              placeholder="搜索学生姓名 / 学号"
              allowClear
              onSearch={(v) => {
                setKeyword(v);
                setPage(1);
              }}
            />
            <Tabs
              activeKey={group}
              onChange={(key) => {
                setGroup(key as typeof group);
                setPage(1);
              }}
              items={ENTERPRISE_GROUP_TABS.map(({ key, label }) => ({ key, label }))}
              size="small"
              style={{ marginBottom: 0 }}
            />
            <div style={{ minHeight: 240 }}>
              {listLoading ? (
                <div style={{ display: "flex", justifyContent: "center", padding: 40 }}>
                  <Spin />
                </div>
              ) : list.items.length === 0 ? (
                <Empty description="暂无投递" />
              ) : (
                list.items.map((item: EnterpriseApplicationItem) => (
                  <div
                    key={item.id}
                    onClick={() => void openDetail(item.id)}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      padding: "10px 12px",
                      border: "1px solid #e2e8f0",
                      borderRadius: 8,
                      marginBottom: 8,
                      cursor: "pointer",
                      background: selectedId === item.id ? "#f0f9ff" : "#fff",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>
                        {item.student.name}
                        <Text type="secondary" style={{ fontSize: 12, fontWeight: 400, marginInlineStart: 8 }}>
                          {item.jobTitle}
                        </Text>
                      </div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {formatDateTime(item.createdAt)}
                        {item.employerNote ? ` · 备注：${item.employerNote.slice(0, 12)}` : ""}
                      </Text>
                    </div>
                    <Tag color={APPLICATION_STATUS_META[item.status].color} style={{ marginInlineEnd: 0 }}>
                      {APPLICATION_STATUS_META[item.status].label}
                    </Tag>
                  </div>
                ))
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <Pagination
                simple
                current={list.page}
                pageSize={list.pageSize}
                total={list.total}
                onChange={(p) => setPage(p)}
              />
            </div>
          </Space>
        </Card>

        {/* 右侧：候选人详情 */}
        <Card style={{ flex: "1 1 480px", minWidth: 420 }} title="候选人详情">
          {renderDetail()}
        </Card>
      </div>

      {/* 状态变更确认弹窗（附说明，随通知发送给学生） */}
      <Modal
        open={actionModal !== null}
        title={
          actionModal
            ? `确认${actionModal.status === "INTERVIEW_INVITED" ? "发送面试邀约" : APPLICATION_STATUS_META[actionModal.status].label}`
            : ""
        }
        okText="确认"
        cancelText="取消"
        confirmLoading={actionSubmitting}
        onOk={() => void submitStatus()}
        onCancel={() => setActionModal(null)}
        destroyOnClose
      >
        <div style={{ marginBottom: 8 }}>
          <Text type="secondary">
            确认后投递状态将变更为「
            {actionModal ? applicationStatusLabel(actionModal.status) : ""}」，并通过站内消息通知学生。
          </Text>
        </div>
        <TextArea
          rows={3}
          value={actionNote}
          onChange={(e) => setActionNote(e.target.value)}
          placeholder={actionModal ? STATUS_ACTIONS.find((a) => a.status === actionModal.status)?.placeholder : ""}
          maxLength={500}
        />
      </Modal>
    </div>
  );
}
