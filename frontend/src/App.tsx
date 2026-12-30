import { Navigate, Route, Routes } from "react-router-dom";
import { BasicLayout } from "./layouts/BasicLayout";
import { HomePage } from "./pages/HomePage";
import { LoginPage } from "./pages/LoginPage";
import { RequireAuth } from "./auth/RequireAuth";
import { LoginRedirect } from "./auth/LoginRedirect";
import { RoleDashboardPage } from "./pages/RoleDashboardPage";
import { StudentResumePage } from "./pages/student-resume/StudentResumePage";
import { StudentPrivacyPage } from "./pages/student-privacy/StudentPrivacyPage";
import { StudentRegisterPage } from "./pages/student-register/StudentRegisterPage";
import { AdminStudentsPage } from "./pages/admin-students/AdminStudentsPage";
import { AdminEmploymentDataPage } from "./pages/admin-employment-data/AdminEmploymentDataPage";
import { AdminEmploymentAnalysisPage } from "./pages/admin-employment-analysis/AdminEmploymentAnalysisPage";
import { AdminTrendReportPage } from "./pages/admin-trend-report/AdminTrendReportPage";
import { StudentTrendReportsPage } from "./pages/student-trend/StudentTrendReportsPage";
import { StudentCoursesPage } from "./pages/student-courses/StudentCoursesPage";
import { StudentCareerCenterPage } from "./pages/student-career/StudentCareerCenterPage";
import { AdminCoursesPage } from "./pages/admin-courses/AdminCoursesPage";
import { StudentEarlyPage } from "./pages/student-early/StudentEarlyPage";
import { CompanyRegisterPage } from "./pages/CompanyRegisterPage";
import { CompanyProfilePage } from "./pages/company-profile/CompanyProfilePage";
import { AdminCompaniesPage } from "./pages/AdminCompaniesPage";
import { JobLibraryPage } from "./pages/job-library/JobLibraryPage";
import { CompanyJobsPage } from "./pages/company-jobs/CompanyJobsPage";
import { CompanyJobPublishPage } from "./pages/company-jobs/CompanyJobPublishPage";
import { CompanyStudentsPage } from "./pages/company-students/CompanyStudentsPage";
import { AdminJobsPage } from "./pages/admin-jobs/AdminJobsPage";
import { StudentJobsPage } from "./pages/student-jobs/StudentJobsPage";
import { JobDetailPage } from "./pages/job-detail/JobDetailPage";
import { StudentApplicationsPage } from "./pages/student-applications/StudentApplicationsPage";
import { CompanyCandidatesPage } from "./pages/company-applications/CompanyCandidatesPage";
import { AdminWeightsPage } from "./pages/admin-weights/AdminWeightsPage";
import { AdminDashboardPage } from "./pages/admin-dashboard/AdminDashboardPage";
import { NotificationCenterPage } from "./pages/notification/NotificationCenterPage";
import { SysAccountsPage } from "./pages/sys-accounts/SysAccountsPage";
import { SystemConfigPage } from "./pages/sys-config/SystemConfigPage";
import { AuditLogsPage } from "./pages/sys-logs/AuditLogsPage";
import { SysBackupPage } from "./pages/sys-backup/SysBackupPage";

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/auth/redirect" element={<LoginRedirect />} />
      <Route path="/register/student" element={<StudentRegisterPage />} />
      <Route path="/register/company" element={<CompanyRegisterPage />} />

      {/* 公开页面（门户） */}
      <Route element={<BasicLayout />}>
        <Route path="/" element={<HomePage />} />
        {/* 岗位库与岗位详情：仅学生/就业办/系统管理员（企业无岗位库浏览权限，匿名跳登录） */}
        <Route element={<RequireAuth roles={["STUDENT", "EMPLOYMENT_ADMIN", "SYSTEM_ADMIN"]} />}>
          <Route path="jobs" element={<JobLibraryPage />} />
          {/* T10：P14 岗位详情（完整字段 + 来源标签） */}
          <Route path="jobs/:id" element={<JobDetailPage />} />
        </Route>

        {/* 学生中心：STUDENT */}
        <Route element={<RequireAuth roles={["STUDENT"]} />}>
          <Route path="student/dashboard" element={<RoleDashboardPage role="STUDENT" />} />
          {/* T10：P13 推荐岗位列表（筛选/排序/分页 + 匹配度展示） */}
          <Route path="student/jobs" element={<StudentJobsPage />} />
          {/* T06：P11 结构化简历编辑（七组 Tab + 附件上传） */}
          <Route path="student/resume" element={<StudentResumePage />} />
          {/* T07：P12 隐私设置（三档可见性 + 数据授权与撤回） */}
          <Route path="student/privacy" element={<StudentPrivacyPage />} />
          {/* T15：P16 投递管理（状态筛选 + 时间线详情 + 撤销） */}
          <Route path="student/applications" element={<StudentApplicationsPage />} />
          {/* F12-01：P17 就业指导中心（分年级指导 + 课程/资料推荐 + 报告入口） */}
          <Route path="student/career-center" element={<StudentCareerCenterPage />} />
          {/* F12：P17 就业早知道（F12-03 趋势报告查看入口） */}
          <Route path="student/early" element={<StudentEarlyPage />} />
          {/* F11/F12-03：P17b 学生端已发布就业趋势报告（?id= 直达详情） */}
          <Route path="student/trend-reports" element={<StudentTrendReportsPage />} />
          {/* F13：P18 课程中心（定向浏览/收藏/报名/兴趣标签） */}
          <Route path="student/courses" element={<StudentCoursesPage />} />
        </Route>

        {/* 企业中心：ENTERPRISE */}
        <Route element={<RequireAuth roles={["ENTERPRISE"]} />}>
          <Route path="company/dashboard" element={<RoleDashboardPage role="ENTERPRISE" />} />
          {/* T08：P21 企业资料（只读名称/信用代码 + 可编辑表单 + 执照预览） */}
          <Route path="company/profile" element={<CompanyProfilePage />} />
          {/* T14：P24 推荐学生（按岗位维度展示匹配结果 + 匹配明细抽屉） */}
          <Route path="company/students" element={<CompanyStudentsPage />} />
          {/* T15：P25 候选人管理（投递列表 + 候选人详情/备注/状态变更） */}
          <Route path="company/applications" element={<CompanyCandidatesPage />} />
          {/* T09：P22/P23 岗位发布与管理 */}
          <Route path="company/jobs" element={<CompanyJobsPage />} />
          <Route path="company/jobs/publish" element={<CompanyJobPublishPage />} />
          <Route path="company/jobs/publish/:id" element={<CompanyJobPublishPage />} />
        </Route>

        {/* 就业办后台：EMPLOYMENT_ADMIN */}
        <Route element={<RequireAuth roles={["EMPLOYMENT_ADMIN"]} />}>
          <Route path="admin/students" element={<AdminStudentsPage />} />
          <Route path="admin/companies" element={<AdminCompaniesPage />} />
          {/* T09：P43 岗位审核 */}
          <Route path="admin/jobs" element={<AdminJobsPage />} />
          {/* T11：P44 匹配权重配置 */}
          <Route path="admin/weights" element={<AdminWeightsPage />} />
          {/* F11：P46 历届就业数据 / P47 就业分析 / P48 趋势报告 */}
          <Route path="admin/employment-data" element={<AdminEmploymentDataPage />} />
          <Route path="admin/employment-analysis" element={<AdminEmploymentAnalysisPage />} />
          <Route path="admin/trend-report" element={<AdminTrendReportPage />} />
          {/* F13：P49 课程管理（课程列表/分类字典/兴趣统计） */}
          <Route path="admin/courses" element={<AdminCoursesPage />} />
        </Route>

        {/* F8-01：P40 数据看板（就业办管理员/系统管理员共用） */}
        <Route element={<RequireAuth roles={["EMPLOYMENT_ADMIN", "SYSTEM_ADMIN"]} />}>
          <Route path="admin/dashboard" element={<AdminDashboardPage />} />
        </Route>

        {/* 系统管理：SYSTEM_ADMIN */}
        <Route element={<RequireAuth roles={["SYSTEM_ADMIN"]} />}>
          {/* F10-01：P50 账号权限管理（列表/新建/禁用启用/角色修改） */}
          <Route path="sys/accounts" element={<SysAccountsPage />} />
          {/* F10-02：P50 系统配置管理（敏感值掩码显示） */}
          <Route path="sys/config" element={<SystemConfigPage />} />
          {/* F10-03：P51 操作日志审计 */}
          <Route path="sys/logs" element={<AuditLogsPage />} />
          {/* F10-04：P52 备份恢复（备份列表/立即备份/下载/恢复 + 每日自动备份） */}
          <Route path="sys/backup" element={<SysBackupPage />} />
        </Route>

        {/* F9-01：P60 通知中心（公共页面，全部登录用户可见自己的消息） */}
        <Route element={<RequireAuth />}>
          <Route path="notifications" element={<NotificationCenterPage />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
