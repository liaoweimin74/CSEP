/**
 * T17 gradeStage 存量回填（OP-4 / AC-1）——游标分页核心循环，供 prisma/t17-backfill.ts
 * 调用与单元测试（B-3：原 skip/take 分页在「每页更新后行脱离过滤集」时会漏行，
 * 统一改为 orderBy id asc + id gt lastId 游标推进，与 StudentMatchScheduler 同模式）。
 *
 * 口径：按 degree + 当前学年目标毕业年份推断培养阶段（inferGradeStage），
 * 仅更新仍为列默认值的行（重跑零写入，不覆盖运行期手动修改）；
 * ASSOCIATE（专科）无对应枚举，兜底 BACHELOR_1 并计入 associate（DECISION-5 待确认口径）。
 */
import type { EducationLevel, TrainingStage } from '@prisma/client';
import { inferGradeStage } from './grade-stage';

/** 回填依赖的最小客户端形状（PrismaClient / 事务客户端均可，测试打桩用） */
export interface GradeStageBackfillClient {
  student: {
    findMany(args: {
      where: Record<string, unknown>;
      select: { id: true; degree: true; graduationYear: true };
      orderBy: { id: 'asc' };
      take: number;
    }): Promise<Array<{ id: string; degree: EducationLevel; graduationYear: number }>>;
    update(args: { where: { id: string }; data: { gradeStage: TrainingStage } }): Promise<unknown>;
  };
}

/** 回填结果统计 */
export interface GradeStageBackfillResult {
  /** 实际写入行数 */
  patched: number;
  /** ASSOCIATE 兜底 BACHELOR_1 行数（DECISION-5） */
  associate: number;
}

/** 回填参数 */
export interface GradeStageBackfillOptions {
  /** 每页行数（游标 take） */
  pageSize: number;
  /** 当前学年目标毕业年份（inferGradeStage 推断依据） */
  targetGraduationYear: number;
  /** 列默认值（仅回填仍为默认值的行） */
  columnDefault?: TrainingStage;
  /** ASSOCIATE 兜底回调（脚本层记 WARN 日志） */
  onAssociate?: (studentId: string) => void;
}

/**
 * 游标分页回填 gradeStage：每页取「仍为默认值且 id > lastId」的行，
 * 更新后行脱离过滤集也不影响游标推进——单次执行覆盖全部存量行（B-3）。
 */
export async function backfillGradeStages(
  client: GradeStageBackfillClient,
  options: GradeStageBackfillOptions,
): Promise<GradeStageBackfillResult> {
  const columnDefault = options.columnDefault ?? 'BACHELOR_1';
  const result: GradeStageBackfillResult = { patched: 0, associate: 0 };
  let lastId: string | null = null;

  for (;;) {
    const rows = await client.student.findMany({
      where: {
        gradeStage: columnDefault,
        ...(lastId ? { id: { gt: lastId } } : {}),
      },
      select: { id: true, degree: true, graduationYear: true },
      orderBy: { id: 'asc' },
      take: options.pageSize,
    });
    if (rows.length === 0) break;

    for (const row of rows) {
      const inferred = inferGradeStage(
        row.degree,
        row.graduationYear,
        options.targetGraduationYear,
      );
      if (inferred === columnDefault) continue; // 已是正确默认值，无需写入
      if (row.degree === 'ASSOCIATE') {
        result.associate += 1;
        options.onAssociate?.(row.id);
      }
      await client.student.update({
        where: { id: row.id },
        data: { gradeStage: inferred },
      });
      result.patched += 1;
    }

    lastId = rows[rows.length - 1]!.id;
    if (rows.length < options.pageSize) break;
  }

  return result;
}
