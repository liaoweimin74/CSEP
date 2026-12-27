import { useCallback, useEffect, useState } from "react";
import {
  App,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Progress,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Typography,
} from "antd";import {
  FilePdfOutlined,
  SyncOutlined,
} from "@ant-design/icons";
import {
  addGuidanceNote,
  fetchStudentAiSummary,
  fetchStudentProfile,
  refreshStudentAiSummary,
  setAttentionFlag,
  studentProfilePdfUrl,
} from "../../api/analytics";
import type { AiSummaryResult, StudentProfile } from "../../api/analytics";
import { SimpleChart } from "../../components/charts/SimpleChart";

const { Text, Paragraph } = Typography;

/**
 * P41a 学生个体画像（就业办，对应原型 #admin-student-profile，F11-10）：
 * - 基本信息含培养阶段与画像完整度；
 * - 能力雷达（固定五维口径：技能广度/项目经历/简历完整度/学历背景/投递活跃度）；
 * - 投递漏斗 + 岗位匹配 Top N + 同类学生对比 + 指导记录；
 * - 重点关注开关（F11-10 留痕）+ AI 摘要（未配置降级文案）+ PDF 导出（F11-11）。
 */
export function StudentProfileDrawer({
  studentId,
  onClose,
}: {
  studentId: string;
  onClose: () => void;
}) {
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [ai, setAi] = useState<AiSummaryResult | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [noteContent, setNoteContent] = useState("");
  const [noteMethod, setNoteMethod] = useState<string>("线下面谈");
  const [savingNote, setSavingNote] = useState(false);
  const { message } = App.useApp();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setProfile(await fetchStudentProfile(studentId));
    } catch {
      // 拦截器提示
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadAi = useCallback(
    async (refresh = false) => {
      setAiLoading(true);
      try {
        setAi(refresh ? await refreshStudentAiSummary(studentId) : await fetchStudentAiSummary(studentId));
      } catch {
        // 拦截器提示
      } finally {
        setAiLoading(false);
      }
    },
    [studentId],
  );

  useEffect(() => {
    void loadAi();
  }, [loadAi]);

  const saveNote = async () => {
    if (!noteContent.trim()) return;
    setSavingNote(true);
    try {
      await addGuidanceNote(studentId, { method: noteMethod, content: noteContent.trim() });
      message.success("指导记录已保存");
      setNoteContent("");
      void load();
    } catch {
      // 拦截器提示
    } finally {
      setSavingNote(false);
    }
  };

  const toggleAttention = async (flagged: boolean) => {
    if (!profile) return;
    try {
      await setAttentionFlag(studentId, flagged);
      message.success(flagged ? "已标记重点关注" : "已取消重点关注");
      void load();
    } catch {
      // 拦截器提示
    }
  };

  return (
    <Drawer title="学生个体画像" width={760} open onClose={onClose}>
      {loading || !profile ? (
        <Spin />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {/* 基本信息 + 完整度 + 重点关注开关 */}
          <Card
            size="small"
            title="基本信息"
            extra={
              <Space>
                <Text type={profile.attentionFlagged ? "danger" : "secondary"}>
                  {profile.attentionFlagged ? `重点关注：${profile.attentionReason ?? "已标记"}` : "重点关注"}
                </Text>
                <Switch checked={profile.attentionFlagged} onChange={(v) => void toggleAttention(v)} />
              </Space>
            }
          >
            <Descriptions size="small" column={2}>
              <Descriptions.Item label="姓名">{profile.basic.name}</Descriptions.Item>
              <Descriptions.Item label="学号">{profile.basic.studentNo}</Descriptions.Item>
              <Descriptions.Item label="学院">{profile.basic.college ?? "—"}</Descriptions.Item>
              <Descriptions.Item label="专业">{profile.basic.major}</Descriptions.Item>
              <Descriptions.Item label="学历">{profile.basic.degreeLabel}</Descriptions.Item>
              <Descriptions.Item label="培养阶段">{profile.basic.gradeStage}</Descriptions.Item>
              <Descriptions.Item label="入学/毕业年份">
                {profile.basic.enrollmentYear} / {profile.basic.graduationYear}
              </Descriptions.Item>
              <Descriptions.Item label="期望方向">{profile.intention.expectedJobDirection ?? "—"}</Descriptions.Item>
              <Descriptions.Item label="期望城市" span={2}>
                {profile.intention.expectedCities.join("、") || "—"}
                {profile.intention.expectedSalaryMin !== null &&
                  `（期望薪资 ${profile.intention.expectedSalaryMin}${profile.intention.expectedSalaryMax ? `~${profile.intention.expectedSalaryMax}` : ""}）`}
              </Descriptions.Item>
            </Descriptions>
            <div style={{ marginTop: 8 }}>
              <Text type="secondary">画像完整度</Text>
              <Progress percent={profile.basic.profileCompleteness} size="small" />
            </div>
          </Card>

          {/* 能力雷达（五维固定口径） */}
          <Card size="small" title="能力雷达（技能广度 / 项目经历 / 简历完整度 / 学历背景 / 投递活跃度）">
            <SimpleChart
              type="radar"
              labels={profile.ability.radar.map((d) => d.dimension)}
              datasets={[{ label: "得分", data: profile.ability.radar.map((d) => d.score) }]}
              height={240}
            />
            <Space wrap style={{ marginTop: 8 }}>
              {profile.ability.skillNames.map((s) => (
                <Tag key={s}>{s}</Tag>
              ))}
              {profile.ability.certificates.map((c) => (
                <Tag key={c} color="gold">
                  {c}
                </Tag>
              ))}
            </Space>
          </Card>

          {/* 投递漏斗 */}
          <Card size="small" title="投递漏斗（提交 → 查看 → 面试 → Offer）">
            <SimpleChart
              type="bar"
              labels={["提交", "被查看", "面试", "Offer"]}
              datasets={[
                {
                  label: "次数",
                  data: [profile.funnel.submitted, profile.funnel.viewed, profile.funnel.interview, profile.funnel.offered],
                },
              ]}
              height={200}
            />
            <Text type="secondary">
              查看率 {profile.funnel.viewedRate}% · 面试率 {profile.funnel.interviewRate}% · Offer 率 {profile.funnel.offerRate}%
            </Text>
          </Card>

          {/* 岗位匹配 Top N */}
          <Card size="small" title="岗位匹配 Top N">
            {profile.matchTopN.length ? (
              <Table
                rowKey="jobId"
                size="small"
                pagination={false}
                dataSource={profile.matchTopN}
                columns={[
                  { title: "岗位", dataIndex: "jobTitle", ellipsis: true },
                  { title: "企业", dataIndex: "companyName", width: 150, ellipsis: true },
                  { title: "匹配度", dataIndex: "matchScore", width: 80, render: (v: number) => `${v}%` },
                  { title: "推荐理由", dataIndex: "reason", ellipsis: true },
                ]}
              />
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无匹配结果" />
            )}
          </Card>

          {/* 同类学生对比 */}
          <Card size="small" title={`同类学生对比（同专业同届 ${profile.peer.peerTotal} 人）`}>
            <Descriptions size="small" column={2}>
              <Descriptions.Item label="我的技能数">{profile.peer.mySkillCount}</Descriptions.Item>
              <Descriptions.Item label="同类平均技能数">{profile.peer.avgSkillCount ?? "—"}</Descriptions.Item>
              <Descriptions.Item label="我的投递数">{profile.peer.myApplicationCount}</Descriptions.Item>
              <Descriptions.Item label="同类平均投递数">{profile.peer.avgApplications ?? "—"}</Descriptions.Item>
            </Descriptions>
            {profile.peer.topSkills.length > 0 && (
              <Space wrap style={{ marginTop: 8 }}>
                {profile.peer.topSkills.map((s) => (
                  <Tag key={s.name} color="blue">
                    {s.name}×{s.count}
                  </Tag>
                ))}
              </Space>
            )}
          </Card>

          {/* 指导记录 */}
          <Card size="small" title="就业指导记录">
            {profile.guidanceRecords.length ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {profile.guidanceRecords.map((r) => (
                  <div key={r.id} style={{ borderBottom: "1px solid #f1f5f9", paddingBottom: 8 }}>
                    <Space size={8}>
                      {r.method && <Tag>{r.method}</Tag>}
                      <Text type="secondary">
                        {r.createdByName} · {r.createdAt.slice(0, 16).replace("T", " ")}
                      </Text>
                    </Space>
                    <Paragraph style={{ marginBottom: 0 }}>{r.content}</Paragraph>
                    {r.nextStep && <Text type="secondary">下一步：{r.nextStep}</Text>}
                  </div>
                ))}
              </div>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无指导记录" />
            )}
            <Space.Compact style={{ marginTop: 12, width: "100%" }}>
              <Select
                style={{ width: 120 }}
                value={noteMethod}
                onChange={setNoteMethod}
                options={["线下面谈", "电话", "线上沟通"].map((v) => ({ value: v, label: v }))}
              />
              <Input
                placeholder="记录指导内容（必填）"
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                onPressEnter={() => void saveNote()}
              />
              <Button type="primary" loading={savingNote} onClick={() => void saveNote()}>
                保存
              </Button>
            </Space.Compact>
          </Card>

          {/* AI 摘要（未配置/失败时降级文案） */}
          <Card
            size="small"
            title="AI 个体画像摘要"
            extra={
              <Button size="small" icon={<SyncOutlined />} loading={aiLoading} onClick={() => void loadAi(true)}>
                重新生成
              </Button>
            }
          >
            {aiLoading && !ai ? (
              <Spin />
            ) : ai ? (
              <>
                <Paragraph>{ai.content}</Paragraph>
                <Text type="secondary">
                  来源：{ai.source === "AI" ? "AI 生成" : "统计降级"} · {ai.generatedAt.slice(0, 16).replace("T", " ")}
                  {ai.cached ? "（缓存）" : ""}
                </Text>
              </>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
            )}
          </Card>

          {/* PDF 导出（F11-11） */}
          <Button
            type="primary"
            icon={<FilePdfOutlined />}
            onClick={() => window.open(studentProfilePdfUrl(studentId))}
            block
          >
            导出画像 PDF
          </Button>
        </div>
      )}
    </Drawer>
  );
}
