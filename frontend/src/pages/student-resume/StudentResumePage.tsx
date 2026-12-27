import { useCallback, useEffect, useState } from "react";
import { App, Card, Progress, Spin, Tabs, Typography } from "antd";
import { useAuthStorePersisted } from "../../auth/useAuthStorePersisted";
import { BasicInfoTab, EducationTab } from "./BasicEducationTabs";
import {
  IntentionSummary,
  IntentionTab,
  PortfolioTab,
  ProjectsTab,
  SkillsTab,
} from "./SkillsProjectsIntentPortfolioTabs";
import { AttachmentTab } from "./AttachmentTab";
import { resumeApi, type ResumeView } from "./resume.api";

const { Text, Title } = Typography;

/**
 * P11 简历编辑（对应原型 #page-student-resume）：
 * 七组 Tab——基本信息 / 教育经历 / 技能 / 项目实习 / 求职意向 / 作品链接 / 附件简历；
 * 字段与需求文档 F2-1 一致；每次保存后刷新完整度，并提示完善资料。
 * 路由（协调会话接线）：/student/resume（STUDENT 角色）。
 */
export function StudentResumePage() {
  const [view, setView] = useState<ResumeView | null>(null);
  const [loading, setLoading] = useState(true);
  const hydrated = useAuthStorePersisted();
  const { message } = App.useApp();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await resumeApi.get();
      setView(res.data);
    } catch {
      // 错误由拦截器统一提示
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    void load();
  }, [hydrated, load]);

  /** 子 Tab 保存成功：用返回的最新视图刷新（不再请求一次） */
  const onSaved = (latest: ResumeView) => {
    setView(latest);
    if (latest.profileCompleteness >= 100) {
      message.success("简历已完整，匹配结果将实时重算");
    }
  };

  if (!hydrated || (loading && !view)) {
    return (
      <div style={{ display: "flex", justifyContent: "center", paddingTop: 120 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (!view) {
    return (
      <Card>
        <Text type="secondary">简历加载失败，请刷新重试</Text>
      </Card>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
        <div>
          <Title level={4} style={{ margin: 0, color: "#0c4a6e" }}>
            简历编辑
          </Title>
          <Text type="secondary">结构化填写便于系统精准匹配，支持上传附件简历</Text>
        </div>
        <div style={{ width: 220 }}>
          <Progress
            percent={view.profileCompleteness}
            size="small"
            status={view.profileCompleteness >= 100 ? "success" : "active"}
            format={(p) => `资料完整度 ${p ?? 0}%`}
          />
        </div>
      </div>

      <Card>
        <Tabs
          defaultActiveKey="basic"
          items={[
            {
              key: "basic",
              label: "基本信息",
              children: <BasicInfoTab basicInfo={view.basicInfo} onSaved={onSaved} />,
            },
            {
              key: "education",
              label: "教育经历",
              children: <EducationTab items={view.educationExperiences} onSaved={onSaved} />,
            },
            {
              key: "skills",
              label: "技能",
              children: <SkillsTab items={view.skills} onSaved={onSaved} />,
            },
            {
              key: "projects",
              label: "项目/实习",
              children: <ProjectsTab items={view.projects} onSaved={onSaved} />,
            },
            {
              key: "intention",
              label: "求职意向",
              children: (
                <div>
                  {view.intention.expectedJobDirection && (
                    <p style={{ color: "#64748b", marginTop: 0 }}>
                      当前意向：<IntentionSummary intention={view.intention} />
                    </p>
                  )}
                  <IntentionTab intention={view.intention} onSaved={onSaved} />
                </div>
              ),
            },
            {
              key: "portfolio",
              label: "作品链接",
              children: <PortfolioTab items={view.portfolioLinks} onSaved={onSaved} />,
            },
            {
              key: "attachment",
              label: "附件简历",
              children: <AttachmentTab attachment={view.resumeAttachment} onChanged={onSaved} />,
            },
          ]}
        />
      </Card>
    </div>
  );
}
