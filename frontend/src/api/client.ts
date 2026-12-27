import axios from "axios";
import type { AxiosRequestConfig } from "axios";
import { message } from "antd";
import { useAuthStore } from "../stores/auth";

/**
 * 统一 API 客户端：
 * - 请求拦截器自动附带 Bearer access token；
 * - 响应拦截器在 401 时尝试用 refreshToken 静默续期（并发请求只刷新一次），
 *   续期失败则清空登录态并跳转登录页。
 */
export const api = axios.create({ baseURL: "/api", timeout: 15000 });

/** 请求级静默错误标记（axios 扩展字段）：预期中的错误（如匹配结果未生成的 404）由调用方自行处理 */
export type SilentRequestConfig = AxiosRequestConfig & { __silent?: boolean };
export function silentConfig(): SilentRequestConfig {
  return { __silent: true };
}

let refreshing: Promise<string | null> | null = null;

/** 用 refreshToken 换新 access token（单飞：并发 401 只发一次刷新请求） */
function refreshAccessToken(): Promise<string | null> {
  if (!refreshing) {
    refreshing = axios
      .post<{ accessToken: string; refreshToken: string }>(
        "/api/auth/refresh",
        { refreshToken: useAuthStore.getState().refreshToken },
        { timeout: 15000 },
      )
      .then((res) => {
        useAuthStore.getState().setTokens(res.data.accessToken, res.data.refreshToken);
        return res.data.accessToken;
      })
      .catch(() => {
        useAuthStore.getState().clear();
        return null;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().accessToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  async (err) => {
    const { response, config } = err;
    const skipUrls = ["/auth/login", "/auth/refresh"];

    if (
      response?.status === 401 &&
      config &&
      !config.__retried &&
      !skipUrls.some((u) => config.url?.includes(u))
    ) {
      config.__retried = true;
      const newToken = await refreshAccessToken();
      if (newToken) {
        config.headers.Authorization = `Bearer ${newToken}`;
        return api.request(config);
      }
      // 刷新失败已清空登录态；SPA 内通过事件交给路由守卫跳转
      window.location.assign(`/login?expired=1&from=${encodeURIComponent(window.location.pathname)}`);
      return Promise.reject(err);
    }

    // 统一错误提示（后端返回 {message: string}；数组时为校验错误拼接）。
    // 请求级静默：config.__silent = true 时由调用方自行处理错误（如预期中的 404）
    if (!err.__silent && !(config as SilentRequestConfig | undefined)?.__silent) {
      const data = response?.data;
      const msg = Array.isArray(data?.message)
        ? data.message.join("；")
        : (data?.message ?? err.message ?? "请求失败");
      void message.error(msg);
    }
    return Promise.reject(err);
  },
);
