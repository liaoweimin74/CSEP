/**
 * T17 gradeStage 回填游标分页单测（B-3 回归断言，Prisma 打桩无真实 DB）：
 * - 存量 > pageSize（跨多页）：游标 orderBy id asc + id gt lastId 推进，
 *   每行恰回填一次不漏行（原 skip/take 分页在「每页更新后行脱离过滤集、skip 等步前进」
 *   时会漏行——1,200 行只回填约一半）；
 * - 游标续接：第 N+1 页查询条件 id gt 第 N 页末行 id；
 * - 幂等重跑：全部回填后重跑零写入；
 * - 推断为列默认值（如 ASSOCIATE → BACHELOR_1）的行不写库。
 */
import { backfillGradeStages, type GradeStageBackfillClient } from './grade-stage-backfill';

const TARGET = 2027;

interface Row {
  id: string;
  degree: string;
  graduationYear: number;
  gradeStage: string;
  updates: number;
}

/** 模拟 Prisma student 模型：findMany 尊重 gradeStage 过滤集与 id 游标（orderBy id asc） */
function makeClient(db: Row[]) {
  return {
    student: {
      findMany: jest.fn(
        async ({
          where,
          take,
        }: {
          where: { gradeStage: string; id?: { gt: string } };
          take: number;
        }) => {
          const cursor = where.id?.gt;
          return db
            .filter((row) => row.gradeStage === where.gradeStage && (!cursor || row.id > cursor))
            .sort((a, b) => (a.id < b.id ? -1 : 1))
            .slice(0, take)
            .map(({ id, degree, graduationYear }) => ({ id, degree, graduationYear }));
        },
      ),
      update: jest.fn(
        async ({ where, data }: { where: { id: string }; data: { gradeStage: string } }) => {
          const row = db.find((r) => r.id === where.id)!;
          row.gradeStage = data.gradeStage;
          row.updates += 1;
          return row;
        },
      ),
    },
  } as unknown as GradeStageBackfillClient & {
    student: { findMany: jest.Mock; update: jest.Mock };
  };
}

describe('backfillGradeStages（B-3 游标分页）', () => {
  it('存量 > pageSize：跨多页回填每行恰一次、游标按末行 id 续接（原 skip 分页漏行场景回归）', async () => {
    // 7 行存量（pageSize=3 → 3 页）：全部推断为非默认值（remaining ≤ 2 → BACHELOR_4/_3/_2）
    const db: Row[] = Array.from({ length: 7 }, (_, i) => ({
      id: `s-${i + 1}`,
      degree: 'BACHELOR',
      graduationYear: TARGET - 1 + (i % 3), // remaining ∈ {-1, 0, 1} → BACHELOR_4/BACHELOR_3
      gradeStage: 'BACHELOR_1',
      updates: 0,
    }));
    const client = makeClient(db);

    const result = await backfillGradeStages(client, { pageSize: 3, targetGraduationYear: TARGET });

    expect(result.patched).toBe(7);
    expect(result.associate).toBe(0);
    // 每行恰更新一次（漏行则 updates=0、重复回填则 >1）
    for (const row of db) {
      expect(row.updates).toBe(1);
      expect(row.gradeStage).not.toBe('BACHELOR_1');
    }
    // 游标续接：第 2/3 页查询条件 id gt 前页末行 id（s-3 → s-6）
    const cursors = client.student.findMany.mock.calls.map(
      (call: [{ where: { id?: { gt?: string } } }]) => call[0].where.id?.gt ?? null,
    );
    expect(cursors).toEqual([null, 's-3', 's-6']);
    // 3 页覆盖 7 行（skip 分页在此场景只会覆盖 ~4 行）
    expect(client.student.findMany).toHaveBeenCalledTimes(3);
  });

  it('「更新后行脱离过滤集 + 尾页不满页」场景：游标推进不受结果集收缩影响', async () => {
    // 第 1 页 3 行全部更新（脱离过滤集），第 2 页仍有 2 行待回填（pageSize=3）
    const db: Row[] = [
      ...Array.from({ length: 3 }, (_, i) => ({
        id: `a-${i + 1}`,
        degree: 'MASTER',
        graduationYear: TARGET,
        gradeStage: 'BACHELOR_1',
        updates: 0,
      })),
      ...Array.from({ length: 2 }, (_, i) => ({
        id: `b-${i + 1}`,
        degree: 'DOCTORATE',
        graduationYear: TARGET,
        gradeStage: 'BACHELOR_1',
        updates: 0,
      })),
    ];
    const client = makeClient(db);

    const result = await backfillGradeStages(client, { pageSize: 3, targetGraduationYear: TARGET });

    expect(result.patched).toBe(5);
    expect(db.every((row) => row.updates === 1)).toBe(true);
    expect(client.student.findMany).toHaveBeenCalledTimes(2);
  });

  it('幂等重跑：全部回填后重跑零写入、零页扫描', async () => {
    const db: Row[] = Array.from({ length: 4 }, (_, i) => ({
      id: `s-${i + 1}`,
      degree: 'BACHELOR',
      graduationYear: TARGET - 1,
      gradeStage: 'BACHELOR_1',
      updates: 0,
    }));
    const client = makeClient(db);
    await backfillGradeStages(client, { pageSize: 3, targetGraduationYear: TARGET });
    expect(client.student.update).toHaveBeenCalledTimes(4);

    const rerun = await backfillGradeStages(client, { pageSize: 3, targetGraduationYear: TARGET });

    expect(rerun.patched).toBe(0);
    expect(rerun.associate).toBe(0);
    // 首跑 2 页（3 + 1 尾页）+ 重跑首查即空集合终止
    expect(client.student.findMany).toHaveBeenCalledTimes(3);
    expect(client.student.update).toHaveBeenCalledTimes(4); // 不重复写
  });

  it('ASSOCIATE（专科）推断为列默认值 BACHELOR_1：不写库、计入 associate=0（DECISION-5 口径）', async () => {
    const db: Row[] = [
      {
        id: 'p-1',
        degree: 'ASSOCIATE',
        graduationYear: TARGET,
        gradeStage: 'BACHELOR_1',
        updates: 0,
      },
    ];
    const client = makeClient(db);

    const result = await backfillGradeStages(client, {
      pageSize: 10,
      targetGraduationYear: TARGET,
    });

    expect(result.patched).toBe(0);
    expect(result.associate).toBe(0);
    expect(client.student.update).not.toHaveBeenCalled();
  });
});
