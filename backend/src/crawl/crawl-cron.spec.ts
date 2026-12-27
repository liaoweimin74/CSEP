import { matchesCronExpression, parseCronExpression } from './crawl-cron';

describe('crawl-cron（F5-05 定时抓取频率）', () => {
  describe('parseCronExpression', () => {
    it('解析标准 5 字段表达式', () => {
      const expr = parseCronExpression('0 2 * * *');
      expect(expr).not.toBeNull();
      expect(expr!.minute.values).toEqual(new Set([0]));
      expect(expr!.hour.values).toEqual(new Set([2]));
      expect(expr!.dayOfMonth.restricted).toBe(false);
      expect(expr!.dayOfWeek.restricted).toBe(false);
    });

    it('支持列表、区间与步长', () => {
      const expr = parseCronExpression('0,30 8-18/2 * * 1-5');
      expect(expr).not.toBeNull();
      expect(expr!.minute.values).toEqual(new Set([0, 30]));
      expect(expr!.hour.values).toEqual(new Set([8, 10, 12, 14, 16, 18]));
      expect(expr!.dayOfWeek.values).toEqual(new Set([1, 2, 3, 4, 5]));
    });

    it('周字段 7 归一化为周日（0）', () => {
      const expr = parseCronExpression('0 0 * * 7');
      expect(expr!.dayOfWeek.values).toEqual(new Set([0]));
    });

    it('非法表达式返回 null', () => {
      expect(parseCronExpression('0 2 * *')).toBeNull(); // 4 字段
      expect(parseCronExpression('60 2 * * *')).toBeNull(); // 分钟越界
      expect(parseCronExpression('0 25 * * *')).toBeNull(); // 小时越界
      expect(parseCronExpression('0 2 * * 9')).toBeNull(); // 周越界
      expect(parseCronExpression('0 2 * * 1-0')).toBeNull(); // 区间倒置
      expect(parseCronExpression('')).toBeNull();
    });
  });

  describe('matchesCronExpression', () => {
    // 2026-12-27 是周日
    const sunday = new Date(2026, 11, 27, 2, 0, 0);

    it('每日凌晨 02:00 命中 02:00', () => {
      expect(matchesCronExpression('0 2 * * *', sunday)).toBe(true);
    });

    it('每日凌晨 02:00 不命中其它分钟/小时', () => {
      expect(matchesCronExpression('0 2 * * *', new Date(2026, 11, 27, 2, 1, 0))).toBe(false);
      expect(matchesCronExpression('0 2 * * *', new Date(2026, 11, 27, 3, 0, 0))).toBe(false);
    });

    it('星期字段命中/不命中', () => {
      expect(matchesCronExpression('0 2 * * 0', sunday)).toBe(true); // 周日
      expect(matchesCronExpression('0 2 * * 1', sunday)).toBe(false); // 周一
    });

    it('日与周同时受限时取并集（Vixie Cron 语义）', () => {
      // 27 日恰好是周日：dom=27 或 dow=0 任一命中即触发
      expect(matchesCronExpression('0 2 27 * 0', sunday)).toBe(true);
      // 28 日周一：dom=28 命中
      expect(matchesCronExpression('0 2 28 * 0', new Date(2026, 11, 28, 2, 0))).toBe(true);
      // 30 日周三：dom=27/dow=0 均不命中
      expect(matchesCronExpression('0 2 27 * 0', new Date(2026, 11, 30, 2, 0))).toBe(false);
    });

    it('工作日 08:30 表达式按星期过滤', () => {
      const monday = new Date(2026, 11, 28, 8, 30, 0);
      const saturday = new Date(2026, 11, 26, 8, 30, 0);
      expect(matchesCronExpression('30 8 * * 1-5', monday)).toBe(true);
      expect(matchesCronExpression('30 8 * * 1-5', saturday)).toBe(false);
    });

    it('非法表达式永不命中（不会误触发）', () => {
      expect(matchesCronExpression('bad cron', sunday)).toBe(false);
    });
  });
});
