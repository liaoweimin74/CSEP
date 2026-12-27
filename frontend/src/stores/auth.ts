import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { CurrentUser, Role } from "../auth/roles";

interface AuthState {
  accessToken: string | null;
  refreshToken: string | null;
  user: CurrentUser | null;
  /** 登录成功：写入双 token 与用户信息 */
  login: (tokens: { accessToken: string; refreshToken: string }, user: CurrentUser) => void;
  /** 仅更新 token（静默刷新后） */
  setTokens: (accessToken: string, refreshToken: string) => void;
  /** 用 /auth/me 结果更新用户信息 */
  setUser: (user: CurrentUser) => void;
  /** 退出登录：清空全部登录态 */
  clear: () => void;
  hasRole: (...roles: Role[]) => boolean;
}

/**
 * 登录态 store（localStorage 持久化）。
 * token 存 localStorage 在校内系统可接受；如需更高安全性可改为 httpOnly cookie（T26 再评估）。
 */
export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      accessToken: null,
      refreshToken: null,
      user: null,
      login: (tokens, user) =>
        set({
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          user,
        }),
      setTokens: (accessToken, refreshToken) => set({ accessToken, refreshToken }),
      setUser: (user) => set({ user }),
      clear: () =>
        set({
          accessToken: null,
          refreshToken: null,
          user: null,
        }),
      hasRole: (...roles) => {
        const user = get().user;
        return !!user && roles.includes(user.role);
      },
    }),
    { name: "csep-auth" },
  ),
);
