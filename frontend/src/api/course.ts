import { api } from "./client";

/**
 * F13 培训课程（P49 课程管理 / P18 课程中心）：
 * - 课程卡片：标题/封面/讲师/类型/简介/形式/报名信息；
 * - 行为埋点（浏览/收藏/报名/资源点击）与显式兴趣标签，双口径兴趣统计。
 */

export type CourseForm = "ONLINE_RESOURCE" | "OFFLINE" | "LIVE";
export type CourseResourceType = "EXTERNAL_LINK" | "ATTACHMENT";
export type CourseStatus = "DRAFT" | "PUBLISHED" | "OFFLINE";
export type TrainingStage =
  | "BACHELOR_1"
  | "BACHELOR_2"
  | "BACHELOR_3"
  | "BACHELOR_4"
  | "MASTER_1"
  | "MASTER_2"
  | "MASTER_3"
  | "DOCTORATE";

export const COURSE_FORM_LABELS: Record<CourseForm, string> = {
  ONLINE_RESOURCE: "线上资源",
  OFFLINE: "线下",
  LIVE: "直播",
};

export const COURSE_STATUS_LABELS: Record<CourseStatus, string> = {
  DRAFT: "草稿",
  PUBLISHED: "已发布",
  OFFLINE: "已下架",
};

export const TRAINING_STAGE_LABELS: Record<TrainingStage, string> = {
  BACHELOR_1: "本科大一",
  BACHELOR_2: "本科大二",
  BACHELOR_3: "本科大三",
  BACHELOR_4: "本科大四",
  MASTER_1: "硕士研一",
  MASTER_2: "硕士研二",
  MASTER_3: "硕士研三",
  DOCTORATE: "博士",
};

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export interface CourseCounters {
  view: number;
  favorite: number;
  enroll: number;
  resourceClick: number;
}

export interface EnrollmentState {
  isEnrollableCourse: boolean;
  canEnroll: boolean;
  reason: string | null;
}

export interface CourseCategory {
  id: string;
  name: string;
  description: string | null;
  enabled: boolean;
  courseCount?: number;
  createdAt?: string;
}

export interface AdminCourseItem {
  id: string;
  title: string;
  categoryId: string;
  categoryName: string;
  categoryEnabled: boolean;
  coverUrl: string | null;
  instructor: string | null;
  summary: string;
  form: CourseForm;
  resourceType: CourseResourceType;
  resourceLink: string | null;
  resourceName: string | null;
  targetAll: boolean;
  targetColleges: string[];
  targetMajors: string[];
  targetGrades: TrainingStage[];
  capacity: number | null;
  deadline: string | null;
  status: CourseStatus;
  publishedAt: string | null;
  offlineAt: string | null;
  lastOperatedByName: string | null;
  lastOperatedAt: string | null;
  createdByName: string;
  createdAt: string;
  counters: CourseCounters;
}

export interface CourseCard {
  id: string;
  title: string;
  categoryId: string;
  categoryName: string;
  coverUrl: string | null;
  instructor: string | null;
  summary: string;
  form: CourseForm;
  resourceType: CourseResourceType;
  resourceLink: string | null;
  resourceName: string | null;
  capacity: number | null;
  deadline: string | null;
  publishedAt: string | null;
  recommended: boolean;
  enrollCount?: number;
  remainingSeats?: number;
  enrollment?: EnrollmentState | null;
  favorited?: boolean;
  enrolled?: boolean;
}

export interface InterestStats {
  filters: Record<string, string | undefined>;
  studentCount: number;
  categoryHeat: Array<{
    categoryId: string;
    categoryName: string;
    view: number;
    favorite: number;
    enroll: number;
    resourceClick: number;
    behaviorTotal: number;
    tagCount: number;
  }>;
  gradeCross: Array<{ grade: TrainingStage; byCategory: Record<string, number>; total: number }>;
  monthlyTrend: Array<{ month: string; view: number; favorite: number; enroll: number; resourceClick: number }>;
  reachRates: Array<{ courseId: string; title: string; targetSize: number; viewers: number; rate: number }>;
  generatedAt: string;
}

export interface CoursePayload {
  title: string;
  categoryId: string;
  coverUrl?: string | null;
  instructor?: string | null;
  summary: string;
  form: CourseForm;
  resourceType: CourseResourceType;
  resourceLink: string;
  resourceName?: string | null;
  targetAll: boolean;
  targetColleges?: string[];
  targetMajors?: string[];
  targetGrades?: TrainingStage[];
  capacity?: number | null;
  deadline?: string | null;
}

// ---------------------------------------------------------------------------
// F13-01/F13-02/F13-04 后台接口（P49）
// ---------------------------------------------------------------------------

export async function fetchAdminCourses(params: {
  status?: string;
  categoryId?: string;
  form?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ total: number; items: AdminCourseItem[] }> {
  const res = await api.get("/admin/courses", { params });
  return res.data;
}

export async function createCourse(payload: CoursePayload): Promise<AdminCourseItem> {
  const res = await api.post("/admin/courses", payload);
  return res.data;
}

export async function updateCourse(id: string, payload: Partial<CoursePayload>): Promise<AdminCourseItem> {
  const res = await api.put(`/admin/courses/${id}`, payload);
  return res.data;
}

export async function changeCourseStatus(id: string, action: "PUBLISH" | "OFFLINE", reason?: string) {
  const res = await api.post(`/admin/courses/${id}/status`, { action, reason: reason ?? null });
  return res.data;
}

export async function deleteCourse(id: string) {
  const res = await api.delete(`/admin/courses/${id}`);
  return res.data;
}

export async function fetchCourseCategories(): Promise<{ items: CourseCategory[] }> {
  const res = await api.get("/admin/courses/categories/list");
  return res.data;
}

/** 学生端课程分类列表（GET /courses/categories，全部登录角色可用） */
export async function fetchStudentCategories(): Promise<{ items: CourseCategory[] }> {
  const res = await api.get("/courses/categories");
  return res.data;
}

export async function createCategory(payload: { name: string; description?: string | null; enabled?: boolean }) {
  const res = await api.post("/admin/courses/categories", payload);
  return res.data;
}

export async function updateCategory(id: string, payload: { name?: string; description?: string | null; enabled?: boolean }) {
  const res = await api.put(`/admin/courses/categories/${id}`, payload);
  return res.data;
}

export async function deleteCategory(id: string) {
  const res = await api.delete(`/admin/courses/categories/${id}`);
  return res.data;
}

export async function fetchInterestStats(filters: { college?: string; major?: string; grade?: string }): Promise<InterestStats> {
  const res = await api.get("/admin/courses/interest-stats/view", { params: filters });
  return res.data;
}

export function interestStatsExportUrl(filters: { college?: string; major?: string; grade?: string }): string {
  const params = new URLSearchParams();
  if (filters.college) params.set("college", filters.college);
  if (filters.major) params.set("major", filters.major);
  if (filters.grade) params.set("grade", filters.grade);
  const query = params.toString();
  return `/api/admin/courses/interest-stats/export${query ? `?${query}` : ""}`;
}

// ---------------------------------------------------------------------------
// F13-03 学生接口（P18）
// ---------------------------------------------------------------------------

export async function fetchStudentCourses(params: {
  categoryId?: string;
  form?: string;
  keyword?: string;
  tab?: "FAVORITED" | "ENROLLED";
}): Promise<{ items: CourseCard[]; total: number }> {
  const res = await api.get("/courses", { params });
  return res.data;
}

export async function fetchCourseDetail(id: string): Promise<CourseCard> {
  const res = await api.get(`/courses/${id}`);
  return res.data;
}

export async function favoriteCourse(id: string) {
  await api.post(`/courses/${id}/favorite`);
}

export async function unfavoriteCourse(id: string) {
  await api.delete(`/courses/${id}/favorite`);
}

export async function enrollCourse(id: string) {
  await api.post(`/courses/${id}/enroll`);
}

export async function cancelEnrollCourse(id: string) {
  await api.delete(`/courses/${id}/enroll`);
}

export async function recordResourceClick(id: string) {
  await api.post(`/courses/${id}/resource-click`);
}

export async function fetchInterestTags(): Promise<{ tags: string[]; updatedAt: string | null }> {
  const res = await api.get("/courses/me/tags");
  return res.data;
}

export async function updateInterestTags(tags: string[]): Promise<{ tags: string[]; updatedAt: string | null }> {
  const res = await api.put("/courses/me/tags", { tags });
  return res.data;
}
