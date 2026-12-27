import { useCallback, useEffect, useState } from "react";
import {
  App,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Space,
  Spin,
  Tag,
  Typography,
} from "antd";
import { FilePdfOutlined, SyncOutlined } from "@ant-design/icons";
import {
  addCoopNote,
  enterpriseProfilePdfUrl,
  fetchEnterpriseAiSummary,
  fetchEnterpriseProfile,
  refreshEnterpriseAiSummary,
} from "../../api/analytics";
import type { AiSummaryResult, EnterpriseProfile } from "../../api/analytics";
import { SimpleChart } from "../../components/charts/SimpleChart";

const { Text, Paragraph } = Typography;

/**
 * P42a 企业合作档案（就业办，对应原型 #admin-enterprise-profile，F11-11）：
 * - 双视角：平台运营视角（在招岗位/技能/薪资/投递漏斗/响应时效）+ 历史录用视角（录用趋势/方向）；
 * - 合作备注（留痕）+ AI 摘要 + PDF 导出。
 */
export function EnterpriseProfileDrawer({
  enterpriseId,
  enterpriseName,
  onClose,
}: {
  enterpriseId: string;
  enterpriseName: string;
  onClose: () => void;
}) {
  const [profile, setProfile] = useState<EnterpriseProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [ai, setAi] = useState<AiSummaryResult | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [noteContent, setNoteContent] = useState("");
  const [noteContact, setNoteContact] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const { message } = App.useApp();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setProfile(await fetchEnterpriseProfile(enterpriseId));
    } catch {
      // 拦截器提示
    } finally {
      setLoading(false);
    }
  }, [enterpriseId]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadAi = useCallback(
    async (refresh = false) => {
      setAiLoading(true);
      try {
        setAi(refresh ? await refreshEnterpriseAiSummary(enterpriseId) : await fetchEnterpriseAiSummary(enterpriseId));
      } catch {
        // 拦截器提示
      } finally {
        setAiLoading(false);
      }
    },
    [enterpriseId],
  );

  useEffect(() => {
    void loadAi();
  }, [loadAi]);

  const saveNote = async () => {
    if (!noteContent.trim()) return;
    setSavingNote(true);
    try {
      await addCoopNote(enterpriseId, {
        contact: noteContact.trim() || undefined,
        content: noteContent.trim(),
      });
      message.success("合作备注已保存");
      setNoteContent("");
      setNoteContact("");
      void load();
    } catch {
      // 拦截器提示
    } finally {
      setSavingNote(false);
    }
  };

  return (
    <Drawer title={`企业合作档案：${enterpriseName}`} width={760} open onClose={onClose}>
      {loading || !profile ? (
        <Spin />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <Card size="small" title="企业信息">
            <Descriptions size="small" column={2}>
              <Descriptions.Item label="名称">{profile.basic.name}</Descriptions.Item>
              <Descriptions.Item label="行业">{profile.basic.industry ?? "—"}</Descriptions.Item>
              <Descriptions.Item label="规模">{profile.basic.scale ?? "—"}</Descriptions.Item>
              <Descriptions.Item label="入驻时间">{profile.basic.joinedAt.slice(0, 10)}</Descriptions.Item>
              <Descriptions.Item label="对接人">{profile.basic.contactName}</Descriptions.Item>
              <Descriptions.Item label="联系电话">{profile.basic.contactPhone ?? "—"}</Descriptions.Item>
              <Descriptions.Item label="最近登录">{profile.activity.lastLoginAt?.slice(0, 10) ?? "—"}</Descriptions.Item>
              <Descriptions.Item label="近 30 天发布岗位">{profile.activity.recentPublishedJobs}</Descriptions.Item>
            </Descriptions>
          </Card>

          {/* 平台运营视角 */}
          <Card size="small" title={`平台岗位（共 ${profile.jobs.total} 个，在招 ${profile.jobs.published} 个）`}>
            <Space wrap>
              {profile.jobs.directions.map((d) => (
                <Tag key={d.name} color="blue">
                  {d.name}×{d.count}
                </Tag>
              ))}
            </Space>
            <div style={{ marginTop: 8 }}>
              <Text type="secondary">
                平均薪资 {profile.salary.avgMin ?? "—"}
                {profile.salary.avgMax ? `~${profile.salary.avgMax}` : ""} 元/月 · 技能需求：
                {profile.skillTopN.map((s) => `${s.name}×${s.count}`).join("、") || "—"}
              </Text>
            </div>
            <div style={{ marginTop: 8 }}>
              {Object.entries(profile.educationDistribution).map(([edu, count]) => (
                <Tag key={edu}>{edu}:{count}</Tag>
              ))}
            </div>
          </Card>

          <Card size="small" title="投递漏斗">
            <SimpleChart
              type="bar"
              labels={["提交", "被查看", "面试", "Offer"]}
              datasets={[{ label: "次数", data: [profile.funnel.submitted, profile.funnel.viewed, profile.funnel.interview, profile.funnel.offered] }]}
              height={200}
            />
            <Text type="secondary">
              查看率 {profile.funnel.viewedRate}% · 面试率 {profile.funnel.interviewRate}% · Offer 率 {profile.funnel.offerRate}%
              {profile.response.avgResponseHours !== null && ` · 平均响应 ${profile.response.avgResponseHours} 小时（样本 ${profile.response.sampleCount}）`}
            </Text>
          </Card>

          {/* 历史录用视角 */}
          <Card size="small" title={`历史录用（共 ${profile.history.total} 人）`}>
            {profile.history.trend.length ? (
              <>
                <SimpleChart
                  type="line"
                  labels={profile.history.trend.map((t) => `${t.year}届`)}
                  datasets={[{ label: "录用人数", data: profile.history.trend.map((t) => t.count) }]}
                  height={200}
                />
                <Space wrap style={{ marginTop: 8 }}>
                  {profile.history.directions.map((d) => (
                    <Tag key={d.name}>{d.name}×{d.count}</Tag>
                  ))}
                </Space>
              </>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无历史录用数据" />
            )}
          </Card>

          {/* 合作备注 */}
          <Card size="small" title="合作备注">
            {profile.coopNotes.length ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {profile.coopNotes.map((n) => (
                  <div key={n.id} style={{ borderBottom: "1px solid #f1f5f9", paddingBottom: 8 }}>
                    <Space size={8}>
                      {n.contact && <Tag>{n.contact}</Tag>}
                      <Text type="secondary">
                        {n.createdByName} · {n.createdAt.slice(0, 16).replace("T", " ")}
                      </Text>
                    </Space>
                    <Paragraph style={{ marginBottom: 0 }}>{n.content}</Paragraph>
                  </div>
                ))}
              </div>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无合作备注" />
            )}
            <Space.Compact style={{ marginTop: 12, width: "100%" }}>
              <Input
                style={{ width: 140 }}
                placeholder="对接人（选填）"
                value={noteContact}
                onChange={(e) => setNoteContact(e.target.value)}
              />
              <Input
                placeholder="合作沟通记录（必填）"
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                onPressEnter={() => void saveNote()}
              />
              <Button type="primary" loading={savingNote} onClick={() => void saveNote()}>
                保存
              </Button>
            </Space.Compact>
          </Card>

          {/* AI 摘要 */}
          <Card
            size="small"
            title="AI 企业合作摘要"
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

          <Button
            type="primary"
            icon={<FilePdfOutlined />}
            onClick={() => window.open(enterpriseProfilePdfUrl(enterpriseId))}
            block
          >
            导出合作档案 PDF
          </Button>
        </div>
      )}
    </Drawer>
  );
}
