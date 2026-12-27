import { api } from "./client";
import type { CourseForm, CourseResourceType, TrainingStage } from "./course";

/**
 * F12-01 / F12-02 就业指导中心（P17）：
 * - 分年级（培养阶段）指导聚合：指导文章/资料清单/趋势报告入口（F11/F12-03）/课程入口（F13）；
 * - F12-02 课程/资料推荐：按专业/学院/年级/兴趣标签规则排序（无 AI，理由可复算）。
 */

export type CareerStage = "COGNITION" | "PREPARE" | "SPRINT";

export const CAREER_STAGE_LABELS: Record<CareerStage, string> = {
  COGNITION: "认知期",
  PREPARE: "准备期",
  SPRINT: "冲刺期",
};

export interface GuidanceArticle {
  title: string;
  summary: string;
}

export interface GuidanceResource {
  title: string;
  description: string;
}

export interface StageGuidance {
  focus: string[];
  articles: GuidanceArticle[];
  resources: GuidanceResource[];
}

export interface CareerTrendReportBrief {
  id: string;
  title: string;
  graduationYear: number;
  version: number;
  publishedAt: string | null;
}

export interface CareerCourseCard {
  id: string;
  title: string;
  categoryName: string;
  instructor: string | null;
  summary: string;
  form: CourseForm;
  resourceType: CourseResourceType;
  resourceLink: string | null;
  publishedAt: string | null;
  recommended: boolean;
  score: number;
  reasons: string[];
}

export interface CareerCenterOverview {
  generatedAt: string;
  student: {
    major: string;
    college: string | null;
    gradeStage: TrainingStage;
    expectedJobDirection: string | null;
  };
  stage: { key: CareerStage; label: string; description: string };
  guidance: StageGuidance;
  trendReports: CareerTrendReportBrief[];
  recommendedCourses: CareerCourseCard[];
}

export interface CareerRecommendationList {
  generatedAt: string;
  total: number;
  items: CareerCourseCard[];
}

/** F12-01 就业指导中心聚合（阶段感知 + 指导文章/资料清单 + 报告/课程入口） */
export async function fetchCareerCenter(): Promise<CareerCenterOverview> {
  const res = await api.get<CareerCenterOverview>("/students/me/career-center");
  return res.data;
}

/** F12-02 课程/资料推荐（按专业/学院/年级/兴趣标签规则排序） */
export async function fetchCareerRecommendations(limit?: number): Promise<CareerRecommendationList> {
  const res = await api.get<CareerRecommendationList>("/students/me/career-center/recommendations", {
    params: limit ? { limit } : undefined,
  });
  return res.data;
}
