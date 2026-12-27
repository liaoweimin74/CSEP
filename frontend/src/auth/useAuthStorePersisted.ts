import { useEffect, useState } from "react";
import { useAuthStore } from "../stores/auth";

/**
 * zustand persist rehydrate 是异步的：首帧直接读 store 可能拿到未恢复的默认值，
 * 页面会误判「未登录」。该 hook 等待恢复完成后再渲染依赖登录态的内容。
 */
export function useAuthStorePersisted(): boolean {
  const [hydrated, setHydrated] = useState(() => useAuthStore.persist.hasHydrated());

  useEffect(() => {
    const unsub = useAuthStore.persist.onFinishHydration(() => setHydrated(true));
    if (useAuthStore.persist.hasHydrated()) setHydrated(true);
    return unsub;
  }, []);

  return hydrated;
}
