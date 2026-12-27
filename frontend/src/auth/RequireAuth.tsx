import { Navigate, Outlet, useLocation } from "react-router-dom";
import { Spin } from "antd";
import { useAuthStore } from "../stores/auth";
import { useAuthStorePersisted } from "./useAuthStorePersisted";
import type { Role } from "./roles";
import { ROLE_HOME } from "./roles";

/**
 * 路由守卫：
 * - 未登录跳登录页（记录来源，登录后回跳）；
 * - 已登录但角色不符跳到该角色自己的工作台；
 * - 已登录访问 /login 由 LoginRedirect 处理。
 *
 * 用法：<Route element={<RequireAuth roles={["STUDENT"]} />}>
 */
export function RequireAuth({ roles }: { roles?: Role[] }) {
  const user = useAuthStore((s) => s.user);
  const accessToken = useAuthStore((s) => s.accessToken);
  const hydrated = useAuthStorePersisted();
  const location = useLocation();

  // localStorage 登录态恢复中：不判定、不跳转，避免刷新页面时闪跳登录页
  if (!hydrated) {
    return (
      <div style={{ display: "flex", justifyContent: "center", paddingTop: 120 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (!accessToken || !user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (roles && !roles.includes(user.role)) {
    return <Navigate to={ROLE_HOME[user.role]} replace />;
  }

  return <Outlet />;
}
