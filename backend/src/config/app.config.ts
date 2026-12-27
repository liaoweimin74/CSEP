export interface AppConfig {
  port: number;
  databaseUrl: string;
  redisUrl: string;
  minioEndpoint: string;
  minioPort: number;
  minioUseSsl: boolean;
  minioAccessKey: string;
  minioSecretKey: string;
  minioBucket: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  jwtRefreshExpiresIn: string;
  /** F1-07 密码找回：校内邮件与前端重置链接 */
  campusEmailSuffix: string;
  frontendBaseUrl: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPassword: string;
  smtpFrom: string;
  /** 大模型 embedding API（T12 语义维度，OpenAI 兼容协议） */
  embeddingApiUrl: string;
  embeddingApiKey: string;
  embeddingModel: string;
  embeddingDimension: number;
  embeddingTimeoutMs: number;
  embeddingMaxRetries: number;
  embeddingCacheSize: number;
  embeddingCacheTtlMs: number;
  /** T13 匹配队列（BullMQ）：false 时队列停用，匹配触发事件跳过（可手动全量重算补齐） */
  matchQueueEnabled: boolean;
  /** T13 Worker 并发数（每实例同时处理的任务数） */
  matchWorkerConcurrency: number;
  /** T13 match.calculate 任务最大尝试次数 */
  matchJobMaxAttempts: number;
  /** T13 全量重算的学生分页大小 */
  matchRecalcPageSize: number;
  /** T17 学年判定：学年起始月（1-12；生产固定 9——非 9 仅测试/运维配置，启动 WARN） */
  academicYearStartMonth: number;
  /** T17 学年判定时区（IANA 名称，默认 Asia/Shanghai，与学年/通知口径同源） */
  academicYearTimezone: string;
  /** T17 每日自动开启扫描：游标分页批量（默认 100，上限 500） */
  studentMatchScanBatchSize: number;
  /** T17 每日自动开启扫描：单次最大页数（默认 50，即单次最多约 5000 名候选学生） */
  studentMatchScanMaxPages: number;
  /** T17 扫描单批学生事务处理并发（默认 2） */
  studentMatchScanConcurrency: number;
  /** T17 毕业学年邮件发送并发上限（默认 4） */
  studentMatchMailConcurrency: number;
  /** T17 每批重算入队限速等待毫秒（默认 200） */
  studentMatchEnqueuePaceMs: number;
  /** T17 队列等待任务数背压阈值（超过则本批跳过重算入队转 deferred，默认 2000） */
  studentMatchQueueBacklogThreshold: number;
  /** T17 deferred 补偿集合持久化上限（溢出转记 WARN，默认 10000） */
  studentMatchDeferredLimit: number;
}

/**
 * Central, typed application config (loaded from environment / .env).
 */
export default function appConfig(): AppConfig {
  return {
    port: Number(process.env.PORT ?? 3000),
    databaseUrl: process.env.DATABASE_URL ?? '',
    redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
    minioEndpoint: process.env.MINIO_ENDPOINT ?? 'localhost',
    minioPort: Number(process.env.MINIO_PORT ?? 9000),
    minioUseSsl: process.env.MINIO_USE_SSL === 'true',
    minioAccessKey: process.env.MINIO_ROOT_USER ?? '',
    minioSecretKey: process.env.MINIO_ROOT_PASSWORD ?? '',
    minioBucket: process.env.MINIO_BUCKET ?? 'csep',
    jwtSecret: process.env.JWT_SECRET ?? 'dev-only-secret',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '12h',
    jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',
    campusEmailSuffix: process.env.CAMPUS_EMAIL_SUFFIX ?? '.edu.cn',
    frontendBaseUrl: process.env.FRONTEND_BASE_URL ?? 'http://localhost:5173',
    smtpHost: process.env.SMTP_HOST ?? '',
    smtpPort: Number(process.env.SMTP_PORT ?? 587),
    smtpSecure: process.env.SMTP_SECURE === 'true',
    smtpUser: process.env.SMTP_USER ?? '',
    smtpPassword: process.env.SMTP_PASSWORD ?? '',
    smtpFrom: process.env.SMTP_FROM ?? '学生就业平台 <no-reply@csep.edu.cn>',
    embeddingApiUrl: process.env.EMBEDDING_API_URL ?? 'https://api.deepseek.com/v1/embeddings',
    embeddingApiKey: process.env.EMBEDDING_API_KEY ?? '',
    embeddingModel: process.env.EMBEDDING_MODEL ?? 'text-embedding-v3',
    embeddingDimension: Number(process.env.EMBEDDING_DIMENSION ?? 1536),
    embeddingTimeoutMs: Number(process.env.EMBEDDING_TIMEOUT_MS ?? 15000),
    embeddingMaxRetries: Number(process.env.EMBEDDING_MAX_RETRIES ?? 2),
    embeddingCacheSize: Number(process.env.EMBEDDING_CACHE_SIZE ?? 2000),
    embeddingCacheTtlMs: Number(process.env.EMBEDDING_CACHE_TTL_MS ?? 24 * 60 * 60 * 1000),
    matchQueueEnabled: process.env.MATCH_QUEUE_ENABLED !== 'false',
    matchWorkerConcurrency: Number(process.env.MATCH_WORKER_CONCURRENCY ?? 2),
    matchJobMaxAttempts: Number(process.env.MATCH_JOB_MAX_ATTEMPTS ?? 3),
    matchRecalcPageSize: Number(process.env.MATCH_RECALC_PAGE_SIZE ?? 100),
    academicYearStartMonth: Number(process.env.ACADEMIC_YEAR_START_MONTH ?? 9),
    academicYearTimezone: process.env.ACADEMIC_YEAR_TIMEZONE ?? 'Asia/Shanghai',
    studentMatchScanBatchSize: Number(process.env.STUDENT_MATCH_SCAN_BATCH_SIZE ?? 100),
    studentMatchScanMaxPages: Number(process.env.STUDENT_MATCH_SCAN_MAX_PAGES ?? 50),
    studentMatchScanConcurrency: Number(process.env.STUDENT_MATCH_SCAN_CONCURRENCY ?? 2),
    studentMatchMailConcurrency: Number(process.env.STUDENT_MATCH_MAIL_CONCURRENCY ?? 4),
    studentMatchEnqueuePaceMs: Number(process.env.STUDENT_MATCH_ENQUEUE_PACE_MS ?? 200),
    studentMatchQueueBacklogThreshold: Number(
      process.env.STUDENT_MATCH_QUEUE_BACKLOG_THRESHOLD ?? 2000,
    ),
    studentMatchDeferredLimit: Number(process.env.STUDENT_MATCH_DEFERRED_LIMIT ?? 10000),
  };
}
