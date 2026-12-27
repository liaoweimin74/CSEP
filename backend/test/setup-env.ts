/**
 * e2e 测试环境预设（jest-e2e.json setupFiles）：
 * - 关闭 T13 匹配队列（MATCH_QUEUE_ENABLED=false）：e2e 用打桩 Prisma 的进程内应用，
 *   若接入真实 Redis 会跨套件共享队列（任务互串、句柄不释放）；
 *   队列/任务处理行为由 src/match/queue 单测覆盖（BullMQ 打桩）。
 */
process.env.MATCH_QUEUE_ENABLED = 'false';
