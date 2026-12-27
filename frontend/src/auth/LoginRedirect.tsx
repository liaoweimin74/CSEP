import { Navigate, useLocation } from "react-router-dom";
import { useAuthStore } from "../stores/auth";
import { ROLE_HOME } from "./roles";

/** 已登录用户访问 /login 时直接跳到其角色工作台。 */
export function LoginRedirect() {
  const user = useAuthStore((s) => s.user);
  const accessToken = useAuthStore((s) => s.accessToken);
  const location = useLocation();

  if (accessToken && user) {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from ?? ROLE_HOME[user.role]} replace />;
  }
  return <Navigate to="/login" replace />;
}
