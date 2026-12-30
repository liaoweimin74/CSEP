import { useState } from "react";
import { Avatar, Badge, Button, Dropdown, Layout, Menu, Space, Tag } from "antd";
import type { ItemType as MenuItemType } from "antd/es/menu/interface";
import {
  AuditOutlined,
  BellOutlined,
  BankOutlined,
  BarChartOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  FileDoneOutlined,
  FileTextOutlined,
  LockOutlined,
  BulbOutlined,
  ReadOutlined,
  HomeOutlined,
  LogoutOutlined,
  MenuOutlined,
  PlaySquareOutlined,
  SearchOutlined,
  SettingOutlined,
  SlidersOutlined,
  TableOutlined,
  TeamOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { useCallback, useEffect } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuthStore } from "../stores/auth";
import { ROLE_LABELS } from "../auth/roles";
import type { Role } from "../auth/roles";
import { notificationApi } from "../api/notification";
import { AssistantFloatingBall } from "../components/assistant/AssistantFloatingBall";

const { Header, Sider, Content } = Layout;

interface NavItem {
  key: string;
  icon?: React.ReactNode;
  label: React.ReactNode;
  roles?: Role[]; // 不填 = 所有登录用户可见
}

/**
 * Prototype shell: floating rounded sidebar + top bar, brand #0369A1.
 * Nav groups mirror prototype/index.html; role-based filtering uses auth store (T03).
 */
const NAV_ITEMS: Array<{ key: string; type: "group"; label: string; children: NavItem[] }> = [
  {
    key: "public",
    type: "group",
    label: "公共",
    children: [
      { key: "/", icon: <HomeOutlined />, label: <Link to="/">首页</Link> },
      {
        key: "/jobs",
        icon: <SearchOutlined />,
        label: <Link to="/jobs">岗位库</Link>,
        // 岗位库仅学生/就业办/系统管理员可见（企业无岗位库浏览权限，匿名访客不可见）
        roles: ["STUDENT", "EMPLOYMENT_ADMIN", "SYSTEM_ADMIN"],
      },
      {
        key: "/notifications",
        icon: <BellOutlined />,
        label: <Link to="/notifications">消息中心</Link>,
        // F9-01：通知中心为公共页面（P60），全部登录角色可见
        roles: ["STUDENT", "ENTERPRISE", "EMPLOYMENT_ADMIN", "SYSTEM_ADMIN"],
      },
    ],
  },
  {
    key: "student",
    type: "group",
    label: "学生中心",
    children: [
      {
        key: "/student/dashboard",
        icon: <DashboardOutlined />,
        label: <Link to="/student/dashboard">工作台</Link>,
        roles: ["STUDENT"],
      },
      {
        key: "/student/jobs",
        icon: <SearchOutlined />,
        label: <Link to="/student/jobs">推荐岗位</Link>,
        roles: ["STUDENT"],
      },
      {
        key: "/student/applications",
        icon: <FileDoneOutlined />,
        label: <Link to="/student/applications">投递管理</Link>,
        roles: ["STUDENT"],
      },
      {
        key: "/student/resume",
        icon: <ReadOutlined />,
        label: <Link to="/student/resume">简历编辑</Link>,
        roles: ["STUDENT"],
      },
      {
        key: "/student/privacy",
        icon: <LockOutlined />,
        label: <Link to="/student/privacy">隐私设置</Link>,
        roles: ["STUDENT"],
      },
      {
        key: "/student/early",
        icon: <BulbOutlined />,
        label: <Link to="/student/early">就业早知道</Link>,
        roles: ["STUDENT"],
      },
      {
        key: "/student/career-center",
        icon: <BulbOutlined />,
        label: <Link to="/student/career-center">就业指导中心</Link>,
        roles: ["STUDENT"],
      },
      {
        key: "/student/trend-reports",
        icon: <BarChartOutlined />,
        label: <Link to="/student/trend-reports">趋势报告</Link>,
        roles: ["STUDENT"],
      },
      {
        key: "/student/courses",
        icon: <PlaySquareOutlined />,
        label: <Link to="/student/courses">课程中心</Link>,
        roles: ["STUDENT"],
      },
    ],
  },
  {
    key: "company",
    type: "group",
    label: "企业中心",
    children: [
      {
        key: "/company/dashboard",
        icon: <BankOutlined />,
        label: <Link to="/company/dashboard">企业工作台</Link>,
        roles: ["ENTERPRISE"],
      },
      {
        key: "/company/profile",
        icon: <BankOutlined />,
        label: <Link to="/company/profile">企业资料</Link>,
        roles: ["ENTERPRISE"],
      },
      {
        key: "/company/students",
        icon: <UserOutlined />,
        label: <Link to="/company/students">推荐学生</Link>,
        roles: ["ENTERPRISE"],
      },
      {
        key: "/company/applications",
        icon: <TeamOutlined />,
        label: <Link to="/company/applications">候选人管理</Link>,
        roles: ["ENTERPRISE"],
      },
      {
        key: "/company/jobs",
        icon: <BankOutlined />,
        label: <Link to="/company/jobs">岗位管理</Link>,
        roles: ["ENTERPRISE"],
      },
      {
        key: "/company/jobs/publish",
        icon: <BankOutlined />,
        label: <Link to="/company/jobs/publish">岗位发布</Link>,
        roles: ["ENTERPRISE"],
      },
    ],
  },
  {
    key: "admin",
    type: "group",
    label: "就业办后台",
    children: [
      {
        key: "/admin/dashboard",
        icon: <DashboardOutlined />,
        label: <Link to="/admin/dashboard">数据看板</Link>,
        roles: ["EMPLOYMENT_ADMIN", "SYSTEM_ADMIN"],
      },
      {
        key: "/admin/students",
        icon: <UserOutlined />,
        label: <Link to="/admin/students">学生审核</Link>,
        roles: ["EMPLOYMENT_ADMIN"],
      },
      {
        key: "/admin/companies",
        icon: <BankOutlined />,
        label: <Link to="/admin/companies">企业审核</Link>,
        roles: ["EMPLOYMENT_ADMIN"],
      },
      {
        key: "/admin/jobs",
        icon: <ReadOutlined />,
        label: <Link to="/admin/jobs">岗位审核</Link>,
        roles: ["EMPLOYMENT_ADMIN"],
      },
      {
        key: "/admin/weights",
        icon: <SlidersOutlined />,
        label: <Link to="/admin/weights">匹配权重</Link>,
        roles: ["EMPLOYMENT_ADMIN"],
      },
      {
        key: "/admin/employment-data",
        icon: <TableOutlined />,
        label: <Link to="/admin/employment-data">历届就业数据</Link>,
        roles: ["EMPLOYMENT_ADMIN"],
      },
      {
        key: "/admin/employment-analysis",
        icon: <BarChartOutlined />,
        label: <Link to="/admin/employment-analysis">就业数据分析</Link>,
        roles: ["EMPLOYMENT_ADMIN"],
      },
      {
        key: "/admin/trend-report",
        icon: <FileTextOutlined />,
        label: <Link to="/admin/trend-report">趋势报告</Link>,
        roles: ["EMPLOYMENT_ADMIN"],
      },
      {
        key: "/admin/courses",
        icon: <PlaySquareOutlined />,
        label: <Link to="/admin/courses">课程管理</Link>,
        roles: ["EMPLOYMENT_ADMIN"],
      },
    ],
  },
  {
    key: "sys",
    type: "group",
    label: "系统管理",
    children: [
      {
        key: "/sys/accounts",
        icon: <UserOutlined />,
        label: <Link to="/sys/accounts">账号权限</Link>,
        roles: ["SYSTEM_ADMIN"],
      },
      {
        key: "/sys/config",
        icon: <SettingOutlined />,
        label: <Link to="/sys/config">系统配置</Link>,
        roles: ["SYSTEM_ADMIN"],
      },
      {
        key: "/sys/logs",
        icon: <AuditOutlined />,
        label: <Link to="/sys/logs">日志审计</Link>,
        roles: ["SYSTEM_ADMIN"],
      },
      {
        key: "/sys/backup",
        icon: <DatabaseOutlined />,
        label: <Link to="/sys/backup">备份恢复</Link>,
        roles: ["SYSTEM_ADMIN"],
      },
    ],
  },
];

const TITLE_BY_PATH: Record<string, string> = {
  "/": "首页",
  "/login": "账号登录",
  "/jobs": "岗位库",
  "/student/dashboard": "学生工作台",
  "/student/jobs": "推荐岗位",
  "/student/applications": "投递管理",
  "/student/resume": "简历编辑",
  "/student/privacy": "隐私设置",
  "/student/career-center": "就业指导中心",
  "/company/dashboard": "企业工作台",
  "/company/profile": "企业资料",
  "/company/students": "推荐学生",
  "/company/applications": "候选人管理",
  "/company/jobs": "岗位管理",
  "/company/jobs/publish": "发布岗位",
  "/admin/dashboard": "就业办数据看板",
  "/admin/students": "学生审核",
  "/admin/companies": "企业审核",
  "/admin/jobs": "岗位审核",
  "/admin/weights": "匹配权重配置",
  "/admin/employment-data": "历届就业数据管理",
  "/admin/employment-analysis": "就业数据分析",
  "/admin/trend-report": "就业趋势报告",
  "/student/trend-reports": "就业趋势报告",
  "/student/early": "就业早知道",
  "/sys/accounts": "账号权限",
  "/sys/config": "系统配置",
  "/sys/logs": "操作日志审计",
  "/notifications": "通知中心",
};

/** 按当前用户角色过滤导航组（组内无可见项时整组隐藏） */
function filterByRole(
  items: typeof NAV_ITEMS,
  role: Role | undefined,
): typeof NAV_ITEMS {
  if (!role) {
    // 未登录：只保留不带 roles 限制的项
    return items
      .map((g) => ({ ...g, children: g.children.filter((c) => !c.roles) }))
      .filter((g) => g.children.length > 0);
  }
  return items
    .map((g) => ({ ...g, children: g.children.filter((c) => !c.roles || c.roles.includes(role)) }))
    .filter((g) => g.children.length > 0);
}

export function BasicLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const clear = useAuthStore((s) => s.clear);
  // F9-01：顶栏铃铛未读角标；回到通知中心时刷新，从通知中心离开后也保持最新值
  const [unreadCount, setUnreadCount] = useState(0);

  const visibleItems = filterByRole(NAV_ITEMS, user?.role);

  const refreshUnread = useCallback(() => {
    if (!useAuthStore.getState().accessToken) return;
    notificationApi
      .unreadCount()
      .then(({ data }) => setUnreadCount(data.count))
      .catch(() => {
        // 角标非关键路径，失败静默（错误提示也不弹出）
      });
  }, []);

  useEffect(() => {
    refreshUnread();
  }, [refreshUnread, location.pathname, user?.id]);

  const logout = () => {
    // 预留：服务端注销（吊销 refresh token）在后续任务接入；当前仅清本地登录态
    clear();
    navigate("/login", { replace: true });
  };

  return (
    <Layout style={{ minHeight: "100vh", background: "#f8fafc", padding: 12, gap: 12 }}>
      <Layout style={{ background: "transparent", gap: 12, flex: 1 }}>
        <Sider
          collapsible
          collapsed={collapsed}
          onCollapse={setCollapsed}
          theme="light"
          width={228}
          style={{
            background: "#fff",
            borderRadius: 12,
            border: "1px solid #e2e8f0",
            overflow: "auto",
            height: "calc(100vh - 24px)",
            position: "sticky",
            top: 12,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "16px 12px",
              fontWeight: 600,
              fontSize: 15,
              color: "#0c4a6e",
            }}
          >
            <ReadOutlined style={{ color: "#0369a1", fontSize: 20 }} />
            {!collapsed && <span>学生就业平台</span>}
          </div>
          <Menu
            mode="inline"
            items={visibleItems as unknown as MenuItemType[]}
            defaultSelectedKeys={[location.pathname]}
            selectedKeys={[location.pathname]}
            style={{ borderInlineEnd: "none" }}
          />
        </Sider>

        <Content style={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
          <Header
            style={{
              background: "#fff",
              borderRadius: 12,
              border: "1px solid #e2e8f0",
              height: 56,
              paddingInline: 16,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <MenuOutlined
                style={{ fontSize: 16, cursor: "pointer" }}
                onClick={() => setCollapsed(!collapsed)}
              />
              <span style={{ fontWeight: 600, color: "#0c4a6e" }}>
                {TITLE_BY_PATH[location.pathname] ??
                  (location.pathname.startsWith("/jobs/") ? "岗位详情" : "学生就业平台")}
              </span>
            </div>

            {user ? (
              <Space>
                <Badge count={unreadCount} size="small" offset={[-2, 4]}>
                  <BellOutlined
                    style={{ fontSize: 16, color: "#475569", cursor: "pointer" }}
                    onClick={() => navigate("/notifications")}
                  />
                </Badge>
                <Tag color="blue">{ROLE_LABELS[user.role]}</Tag>
                <Dropdown
                  menu={{
                    items: [
                      {
                        key: "logout",
                        icon: <LogoutOutlined />,
                        label: "退出登录",
                        onClick: logout,
                      },
                    ],
                  }}
                >
                  <Space style={{ cursor: "pointer" }}>
                    <Avatar size="small" icon={<UserOutlined />} />
                    <span style={{ color: "#334155" }}>{user.name}</span>
                  </Space>
                </Dropdown>
              </Space>
            ) : (
              <Space>
                <BellOutlined style={{ fontSize: 16, color: "#475569" }} />
                <Button type="primary" size="small" onClick={() => navigate("/login")}>
                  登录
                </Button>
              </Space>
            )}
          </Header>

          <div style={{ padding: "16px 4px", flex: 1 }}>
            <Outlet />
          </div>
        </Content>
      </Layout>
      {/* F14：P19 AI 就业助手悬浮球（仅学生登录后可见） */}
      <AssistantFloatingBall />
    </Layout>
  );
}
