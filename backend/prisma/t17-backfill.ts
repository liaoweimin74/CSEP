/**
 * T17 存量回填脚本（JING-5 / OP-4 / RISK-1 / AC-1，幂等可重跑）
 *
 * 用法（backend/ 目录下，prisma migrate deploy 之后执行）：
 *   npm run prisma:t17-backfill
 *
 * 职责（设计 §1，迁移仅做 DDL、副作用全部在本脚本）：
 *   1. 回填 gradeStage：按 degree + 当前学年目标毕业年份计算
 *      remaining = graduationYear - (Y + 1)：
 *      - BACHELOR：remaining ≤ 0 → BACHELOR_4；1 → BACHELOR_3；2 → BACHELOR_2；其余 → BACHELOR_1
 *      - MASTER：remaining ≤ 0 → MASTER_3；1 → MASTER_2；其余 → MASTER_1
 *      - DOCTORATE → DOCTORATE；ASSOCIATE 无对应枚举，兜底 BACHELOR_1 并记日志
 *        （RISK-8 / DECISION-5，列为待确认产品口径）
 *      仅更新仍为列默认值 BACHELOR_1 的行（B-3：游标分页 orderBy id asc + id gt lastId，
 *      单次执行覆盖全部存量行不漏行；重跑零写入，不覆盖运行期手动修改）。
 *   2. 毕业学年补开与一次性通知：对 ACTIVE + VISIBLE_TO_ENTERPRISE +
 *      graduationYear == Y+1 的存量学生复用 GraduationMatchService.autoEnableForStudent()
 *      （CAS + notifications.metadata.eventKey 去重；skipEnqueue=true——回填在服务发布前
 *      执行，重算入队由次日 01:00 定时扫描/服务启动后的触发钩子补齐）。其余存量保持
 *      matchEnabled=false、不补发通知（OP-4 / TC-F-T17-005：重跑零重复开启/零重复通知）。
 */
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import type { TrainingStage } from '@prisma/client';
import type { AppConfig } from '../src/config/app.config';
import { PrismaService } from '../src/prisma/prisma.service';
import { MatchQueueService } from '../src/match/queue/match-queue.service';
import { GraduationMatchService } from '../src/student/graduation-match.service';
import { StudentMatchMailer } from '../src/student/student-match.mailer';
import { getAcademicYearParts } from '../src/student/academic-year';
import { backfillGradeStages } from '../src/student/grade-stage-backfill';

const prisma = new PrismaClient();

/** 列默认值（仅回填仍为默认值的行，重跑零写入） */
const COLUMN_DEFAULT: TrainingStage = 'BACHELOR_1';

/** 队列入队桩：回填阶段服务尚未发布，跳过重算入队（次日定时扫描/触发钩子补齐） */
function stubMatchQueue(): MatchQueueService {
  const stub = {
    enqueueStudentChanged: () => undefined,
  };
  return stub as unknown as MatchQueueService;
}

async function main(): Promise<void> {
  const config = new ConfigService<AppConfig>() as ConfigService<AppConfig>;
  const graduation = new GraduationMatchService(
    prisma as unknown as PrismaService,
    config,
    stubMatchQueue(),
    new StudentMatchMailer(prisma as unknown as PrismaService, config),
  );
  // 启动校验学年配置（与 GraduationMatchService.onModuleInit 同口径）
  graduation.onModuleInit();

  const now = new Date();
  const targetGraduationYear = getAcademicYearParts(now, {
    startMonth: config.get<number>('academicYearStartMonth'),
    timeZone: config.get<string>('academicYearTimezone'),
  }).targetGraduationYear;

  // -------------------------------------------------------------------------
  // 1. gradeStage 回填（仅仍为列默认值的行；B-3 游标分页防漏行，重跑零写入）
  // -------------------------------------------------------------------------
  const gradeResult = await backfillGradeStages(prisma, {
    pageSize: 500,
    targetGraduationYear,
    columnDefault: COLUMN_DEFAULT,
    onAssociate: (studentId) =>
      console.warn(
        `[t17-backfill] ASSOCIATE（专科）无对应培养阶段枚举，兜底 BACHELOR_1（studentId=${studentId}，DECISION-5 待确认产品口径）`,
      ),
  });
  const gradePatched = gradeResult.patched;
  const associateCount = gradeResult.associate;

  // -------------------------------------------------------------------------
  // 2. 毕业学年补开与一次性通知（复用 autoEnableForStudent：CAS + eventKey 幂等）
  //    where 不含被更新字段，结果集稳定，skip 分页无漏行问题
  // -------------------------------------------------------------------------
  const pageSize = 500;
  let enabled = 0;
  let skipped = 0;
  let failed = 0;
  for (let skip = 0; ; skip += pageSize) {
    const rows = await prisma.student.findMany({
      where: {
        graduationYear: targetGraduationYear,
        privacyLevel: 'VISIBLE_TO_ENTERPRISE',
        user: { status: 'ACTIVE' },
      },
      select: { id: true, userId: true },
      orderBy: { id: 'asc' },
      skip,
      take: pageSize,
    });
    if (rows.length === 0) break;
    for (const row of rows) {
      try {
        const outcome = await graduation.autoEnableForStudent({
          userId: row.userId,
          studentId: row.id,
          targetGraduationYear,
          now,
          skipEnqueue: true,
        });
        if (outcome.enabled) {
          enabled += 1;
        } else {
          skipped += 1; // 同学年已决（eventKey 已存在）或 CAS 败者：重跑零重复
        }
      } catch (err) {
        failed += 1;
        console.warn(
          `[t17-backfill] 自动开启失败（studentId=${row.id}）：${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    if (rows.length < pageSize) break;
  }

  console.log(
    `[t17-backfill] 完成：gradeStage 回填 ${gradePatched} 行（其中 ASSOCIATE 兜底 ${associateCount} 行）；` +
      `毕业学年补开 ${enabled} 人、已决跳过 ${skipped} 人、失败 ${failed} 人` +
      `（targetGraduationYear=${targetGraduationYear}，幂等可重跑）`,
  );
}

// 仅直接执行时运行 main（单测/导入本文件不触发数据库连接）
if (require.main === module) {
  main()
    .catch((err) => {
      console.error('[t17-backfill] 执行失败：', err);
      process.exitCode = 1;
    })
    .finally(() => {
      void prisma.$disconnect();
    });
}

