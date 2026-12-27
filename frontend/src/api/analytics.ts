import { api } from "./client";

/**
 * 就业数据分析（F11）API：
 * - P46 历届就业数据导入与管理（F11-01~04）；
 * - P47 学生就业分析 / 企业岗位需求分析（F11-05~07）；
 * - P48 趋势报告（F11-08~09）；P41a/P42a 个体画像（F11-10~11）。
 */

// ---------------------------------------------------------------------------
// P46 历届就业数据
// ---------------------------------------------------------------------------

export const DESTINATION_LABELS: Record<string, string> = {
  EMPLOYED: "就业",
  FURTHER_STUDY: "升学",
  ABROAD: "出国",
  FREELANCE: "自由职业",
  UNEMPLOYED: "待就业",
};

export const DEGREE_LABELS: Record<string, string> = {
  ASSOCIATE: "专科",
  BACHELOR: "本科",
  MASTER: "硕士",
  DOCTORATE: "博士",
};

export const TRAINING_STAGE_LABELS: Record<string, string> = {
  BACHELOR_1: "大一",
  BACHELOR_2: "大二",
  BACHELOR_3: "大三",
  BACHELOR_4: "大四",
  MASTER_1: "研一",
  MASTER_2: "研二",
  MASTER_3: "研三",
  DOCTORATE: "博士",
};

export interface EmploymentRecordItem {
  id: string;
  graduationYear: number;
  studentNo: string;
  name: string;
  major: string;
  college: string | null;
  degree: string;
  trainingStage: string | null;
  destinationType: string;
  employer: string | null;
  jobTitle: string | null;
  city: string | null;
  industry: string | null;
  orgNature: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  source: string;
  importBatchNo: string | null;
  overwriteCount: number;
  lastOverwriteAt: string | null;
  lastUpdatedByName: string | null;
  updatedAt: string;
}

export interface EmploymentRecordList {
  total: number;
  page: number;
  pageSize: number;
  items: EmploymentRecordItem[];
}

export interface EmploymentRecordPayload {
  graduationYear: number;
  studentNo: string;
  name: string;
  major: string;
  college?: string | null;
  degree: string;
  trainingStage?: string | null;
  destinationType: string;
  employer?: string | null;
  jobTitle?: string | null;
  city?: string | null;
  industry?: string | null;
  orgNature?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
}

export interface ImportPreviewReport {
  fileName: string;
  totalRows: number;
  validCount: number;
  errorCount: number;
  errors: Array<{ row: number; field: string; message: string }>;
  unknownIndustries: string[];
  backfilledColleges: Array<{ major: string; college: string }>;
  nameConflicts: Array<{
    row: number;
    graduationYear: number;
    studentNo: string;
    existingName: string;
    importName: string;
  }>;
  rows: Array<EmploymentRecordPayload & {
    row: number;
    industryMatched: boolean;
    industryRaw: string | null;
    collegeBackfilled: boolean;
    nameConflict: boolean;
  }>;
}

/** F11-01 模板下载（浏览器下载，与页面统计同源） */
export function fetchTemplateUrl(format: "csv" | "xls"): string {
  return `/api/employment-data/template?format=${format}`;
}

export async function previewImport(file: File): Promise<ImportPreviewReport> {
  const form = new FormData();
  form.append("file", file);
  const { data } = await api.post<ImportPreviewReport>("/employment-data/import/preview", form, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return data;
}

export async function confirmImport(batchNo: string, rows: EmploymentRecordPayload[]) {
  const { data } = await api.post<{ imported: number; overwritten: number; failed: number }>(
    "/employment-data/import/confirm",
    { batchNo, rows },
  );
  return data;
}

export async function fetchEmploymentRecords(params: {
  graduationYear?: number;
  college?: string;
  major?: string;
  destinationType?: string;
  page: number;
  pageSize: number;
}): Promise<EmploymentRecordList> {
  const { data } = await api.get<EmploymentRecordList>("/employment-data/records", { params });
  return data;
}

export async function createEmploymentRecord(payload: EmploymentRecordPayload): Promise<{ id: string }> {
  const { data } = await api.post<{ id: string }>("/employment-data/records", payload);
  return data;
}

export async function updateEmploymentRecord(id: string, payload: EmploymentRecordPayload) {
  const { data } = await api.put<EmploymentRecordItem>(`/employment-data/records/${id}`, payload);
  return data;
}

export async function deleteEmploymentRecord(id: string) {
  await api.delete(`/employment-data/records/${id}`);
}

// ---------------------------------------------------------------------------
// P47 学生就业分析 / 企业岗位需求分析
// ---------------------------------------------------------------------------

export interface DistributionItem {
  name: string;
  count: number;
}

export interface RegionDistributionItem {
  region: string;
  count: number;
  cities: Array<{ city: string; count: number }>;
}

export interface StudentAnalysisSummary {
  kpi: {
    total: number;
    employed: number;
    furtherStudy: number;
    unemployed: number;
    employmentRate: number;
    furtherStudyRate: number;
    unemployedRate: number;
    avgSalaryMin: number | null;
    avgSalaryMax: number | null;
  };
  destinationDistribution: DistributionItem[];
  industryDistribution: DistributionItem[];
  orgNatureDistribution: DistributionItem[];
  directionDistribution: DistributionItem[];
  regionDistribution: RegionDistributionItem[];
  collegeComparison: Array<{
    college: string;
    total: number;
    employmentRate: number;
    furtherStudyRate: number;
    destinations: Record<string, number>;
  }>;
  yearlyTrend: Array<{
    year: number;
    total: number;
    employmentRate: number;
    furtherStudyRate: number;
    avgSalaryMin: number | null;
    avgSalaryMax: number | null;
    industryTop: string | null;
  }>;
}

export interface StudentAnalysisFilters {
  college?: string;
  majors?: string;
  graduationYear?: number;
  degree?: string;
}

export async function fetchStudentSummary(filters: StudentAnalysisFilters): Promise<StudentAnalysisSummary> {
  const { data } = await api.get<StudentAnalysisSummary>("/employment-analysis/student/summary", {
    params: filters,
  });
  return data;
}

export interface StudentRecordDetail {
  id: string;
  graduationYear: number;
  studentNo: string;
  name: string;
  major: string;
  college: string | null;
  degree: string;
  destinationType: string;
  employer: string | null;
  jobTitle: string | null;
  city: string | null;
  industry: string | null;
  orgNature: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
}

export async function fetchStudentRecords(
  filters: StudentAnalysisFilters & { page: number; pageSize: number },
): Promise<{ total: number; page: number; pageSize: number; items: StudentRecordDetail[] }> {
  const { data } = await api.get("/employment-analysis/student/records", { params: filters });
  return data;
}

export interface StudentRecordProfile {
  record: StudentRecordDetail;
  education: {
    major: string;
    college: string | null;
    degree: string;
    degreeLabel: string;
    graduationYear: number;
  };
  peer: {
    peerMajor: string;
    peerYear: number;
    peerTotal: number;
    destinationDistribution: DistributionItem[];
    industryDistribution: DistributionItem[];
    avgSalaryMin: number | null;
    avgSalaryMax: number | null;
  };
}

export async function fetchStudentRecordProfile(id: string): Promise<StudentRecordProfile> {
  const { data } = await api.get<StudentRecordProfile>(
    `/employment-analysis/student/records/${id}/profile`,
  );
  return data;
}

export interface EnterpriseAnalysisSummary {
  kpi: {
    historyEmployers: number;
    settledCount: number;
    unsettledCount: number;
    platformJobs: number;
    totalDemand: number;
  };
  demandTrend: Array<{ month: string; count: number }>;
  industryDistribution: DistributionItem[];
  directionDistribution: DistributionItem[];
  skillTopN: DistributionItem[];
  salaryBuckets: Array<{ label: string; count: number }>;
  educationDistribution: DistributionItem[];
  majorDistribution: DistributionItem[];
  regionDistribution: RegionDistributionItem[];
  companies: Array<{
    name: string;
    settled: boolean;
    enterpriseId: string | null;
    industry: string | null;
    historyCount: number;
    platformJobCount: number;
  }>;
}

export interface EnterpriseAnalysisFilters {
  source?: "ALL" | "HISTORY" | "PLATFORM";
  region?: string;
  city?: string;
  industry?: string;
  enterprise?: string;
}

export async function fetchEnterpriseSummary(
  filters: EnterpriseAnalysisFilters,
): Promise<EnterpriseAnalysisSummary> {
  const { data } = await api.get<EnterpriseAnalysisSummary>(
    "/employment-analysis/enterprise/summary",
    { params: filters },
  );
  return data;
}

export interface CompanyProfile {
  name: string;
  settled: boolean;
  enterpriseId: string | null;
  industry: string | null;
  scale: string | null;
  joinedAt: string | null;
  history: {
    total: number;
    trend: Array<{ year: number; count: number }>;
    directions: DistributionItem[];
    majors: DistributionItem[];
  };
  platform: {
    publishedJobs: number;
    directions: DistributionItem[];
    skillTopN: DistributionItem[];
    salaryMin: number | null;
    salaryMax: number | null;
    educationDistribution: Record<string, number>;
  } | null;
}

export async function fetchCompanyProfile(name: string): Promise<CompanyProfile> {
  const { data } = await api.get<CompanyProfile>("/employment-analysis/enterprise/company", {
    params: { name },
  });
  return data;
}

/** F11-07 导出（浏览器下载，与页面统计同源） */
export function exportAnalysisUrl(scope: "student" | "enterprise", format: "xls" | "csv" | "pdf", filters: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  params.set("scope", scope);
  params.set("format", format);
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
  }
  return `/api/employment-analysis/export?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// P48 趋势报告（F11-08/09）
// ---------------------------------------------------------------------------

export interface TrendReportItem {
  id: string;
  title: string;
  graduationYear: number;
  colleges: string[];
  majors: string[];
  status: "DRAFT" | "PUBLISHED" | "OFFLINE";
  version: number;
  aiSource: string | null;
  publishedAt: string | null;
  offlineAt: string | null;
  createdAt: string;
}

export interface TrendReportDetail extends TrendReportItem {
  statistics: StudentAnalysisSummary;
  aiSummary: string | null;
  generatedAt: string;
  publishedByName: string | null;
  offlineReason: string | null;
}

export async function generateTrendReport(input: {
  graduationYear: number;
  colleges?: string[];
  majors?: string[];
}): Promise<TrendReportDetail> {
  const { data } = await api.post<TrendReportDetail>("/trend-reports/generate", input);
  return data;
}

export async function fetchTrendReports(): Promise<TrendReportItem[]> {
  const { data } = await api.get<TrendReportItem[]>("/trend-reports/list");
  return data;
}

export async function fetchTrendReport(id: string): Promise<TrendReportDetail> {
  const { data } = await api.get<TrendReportDetail>(`/trend-reports/detail/${id}`);
  return data;
}

export async function updateTrendReport(id: string, payload: { title?: string; aiSummary?: string }) {
  const { data } = await api.put<TrendReportDetail>(`/trend-reports/${id}`, payload);
  return data;
}

export async function publishTrendReport(id: string): Promise<TrendReportDetail> {
  const { data } = await api.post<TrendReportDetail>(`/trend-reports/${id}/publish`);
  return data;
}

export async function offlineTrendReport(id: string, reason?: string): Promise<TrendReportDetail> {
  const { data } = await api.post<TrendReportDetail>(`/trend-reports/${id}/offline`, { reason });
  return data;
}

// ---------------------------------------------------------------------------
// P41a / P42a 个体画像（F11-10/11）
// ---------------------------------------------------------------------------

export interface StudentProfile {
  basic: {
    studentId: string;
    studentNo: string;
    name: string;
    college: string | null;
    major: string;
    degree: string;
    degreeLabel: string;
    gradeStage: string;
    enrollmentYear: number;
    graduationYear: number;
    matchEnabled: boolean;
    profileCompleteness: number;
  };
  ability: {
    radar: Array<{ dimension: string; score: number }>;
    skillNames: string[];
    certificates: string[];
    projectCount: number;
    projects: Array<{ name: string; type: string | null }>;
  };
  intention: {
    expectedJobDirection: string | null;
    expectedCities: string[];
    expectedSalaryMin: number | null;
    expectedSalaryMax: number | null;
    employmentType: string;
  };
  funnel: {
    submitted: number;
    viewed: number;
    interview: number;
    offered: number;
    viewedRate: number;
    interviewRate: number;
    offerRate: number;
  };
  matchTopN: Array<{
    jobId: string;
    jobTitle: string;
    companyName: string;
    matchScore: number;
    reason: string;
  }>;
  peer: {
    peerTotal: number;
    avgApplications: number | null;
    avgSkillCount: number | null;
    topSkills: Array<{ name: string; count: number }>;
    mySkillCount: number;
    myApplicationCount: number;
  };
  activity: {
    lastLoginAt: string | null;
    resumeUpdatedAt: string | null;
    accountCreatedAt: string;
  };
  guidanceRecords: Array<{
    id: string;
    method: string | null;
    content: string;
    nextStep: string | null;
    createdByName: string;
    createdAt: string;
  }>;
  attentionFlagged: boolean;
  attentionReason: string | null;
}

export interface AiSummaryResult {
  content: string;
  source: string;
  generatedAt: string;
  cached: boolean;
}

export async function fetchStudentProfile(studentId: string): Promise<StudentProfile> {
  const { data } = await api.get<StudentProfile>(`/employment-profiles/students/${studentId}`);
  return data;
}

export async function fetchStudentAiSummary(studentId: string): Promise<AiSummaryResult> {
  const { data } = await api.get<AiSummaryResult>(`/employment-profiles/students/${studentId}/summary`);
  return data;
}

export async function refreshStudentAiSummary(studentId: string): Promise<AiSummaryResult> {
  const { data } = await api.post<AiSummaryResult>(`/employment-profiles/students/${studentId}/summary/refresh`);
  return data;
}

export async function fetchAttentionFlags(studentIds: string[]): Promise<Record<string, boolean>> {
  if (!studentIds.length) return {};
  const { data } = await api.get<Record<string, boolean>>("/employment-profiles/students/flags", {
    params: { ids: studentIds.join(",") },
  });
  return data;
}

export async function addGuidanceNote(
  studentId: string,
  payload: { method: string; content: string; nextStep?: string },
) {
  await api.post(`/employment-profiles/students/${studentId}/notes`, payload);
}

export async function setAttentionFlag(studentId: string, flagged: boolean, reason?: string) {
  await api.post(`/employment-profiles/students/${studentId}/attention`, { flagged, reason });
}

export function studentProfilePdfUrl(studentId: string): string {
  return `/api/employment-profiles/students/${studentId}/export.pdf`;
}

export interface EnterpriseProfile {
  basic: {
    enterpriseId: string;
    name: string;
    industry: string | null;
    scale: string | null;
    contactName: string;
    contactPhone: string | null;
    joinedAt: string;
  };
  jobs: { total: number; published: number; directions: DistributionItem[] };
  skillTopN: DistributionItem[];
  salary: { avgMin: number | null; avgMax: number | null };
  educationDistribution: Record<string, number>;
  funnel: {
    submitted: number;
    viewed: number;
    interview: number;
    offered: number;
    viewedRate: number;
    interviewRate: number;
    offerRate: number;
  };
  response: { avgResponseHours: number | null; sampleCount: number };
  history: {
    total: number;
    trend: Array<{ year: number; count: number }>;
    directions: DistributionItem[];
  };
  activity: { lastLoginAt: string | null; recentPublishedJobs: number };
  coopNotes: Array<{
    id: string;
    contact: string | null;
    content: string;
    createdByName: string;
    createdAt: string;
  }>;
}

export async function fetchEnterpriseProfile(enterpriseId: string): Promise<EnterpriseProfile> {
  const { data } = await api.get<EnterpriseProfile>(`/employment-profiles/enterprises/${enterpriseId}`);
  return data;
}

export async function fetchEnterpriseAiSummary(enterpriseId: string): Promise<AiSummaryResult> {
  const { data } = await api.get<AiSummaryResult>(`/employment-profiles/enterprises/${enterpriseId}/summary`);
  return data;
}

export async function refreshEnterpriseAiSummary(enterpriseId: string): Promise<AiSummaryResult> {
  const { data } = await api.post<AiSummaryResult>(`/employment-profiles/enterprises/${enterpriseId}/summary/refresh`);
  return data;
}

export async function addCoopNote(enterpriseId: string, payload: { contact?: string; content: string }) {
  await api.post(`/employment-profiles/enterprises/${enterpriseId}/notes`, payload);
}

export function enterpriseProfilePdfUrl(enterpriseId: string): string {
  return `/api/employment-profiles/enterprises/${enterpriseId}/export.pdf`;
}

// ---------------------------------------------------------------------------
// 学生端已发布报告（F11-09 发布闭环 / F12-03）
// ---------------------------------------------------------------------------

export async function fetchPublishedTrendReports(): Promise<TrendReportItem[]> {
  const { data } = await api.get<TrendReportItem[]>("/trend-reports/published");
  return data;
}

export async function fetchPublishedTrendReport(id: string): Promise<TrendReportDetail> {
  const { data } = await api.get<TrendReportDetail>(`/trend-reports/published/${id}`);
  return data;
}
