/**
 * D-03（TC-I-019）UpdateMatchEnabledDto 校验行为锁：
 * 以与 main.ts:11-18 **完全一致**的全局 ValidationPipe 配置（M1 既有，禁改）实测 DTO——
 * - 正例：真布尔 true/false 通过校验且透传为布尔；
 * - 负例（非布尔四态）：字符串 "true"/"false" 与数字 1/0 被 @Transform 原样透传后
 *   由 @IsBoolean 拒绝 → 400「matchEnabled 须为布尔值」（契约 v1.1 API-5 口径），
 *   不再被 enableImplicitConversion 隐式转换成布尔后返回 200。
 */
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { UpdateMatchEnabledDto } from './student.dto';

/** 与 main.ts 全局 ValidationPipe 逐项一致的配置（改动 main.ts 时须同步） */
const GLOBAL_PIPE = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
});

const BODY_META = { type: 'body' as const, metatype: UpdateMatchEnabledDto };

describe('UpdateMatchEnabledDto · matchEnabled 非布尔拒绝（D-03 / API-5）', () => {
  it.each([true, false])('正例：布尔 %p 通过校验并按布尔值透传', async (v) => {
    const out = await GLOBAL_PIPE.transform({ matchEnabled: v }, BODY_META);
    expect(out).toBeInstanceOf(UpdateMatchEnabledDto);
    expect(out.matchEnabled).toBe(v);
  });

  it.each(['true', 'false', 1, 0])(
    '负例（非布尔四态）：%p → 400「matchEnabled 须为布尔值」，不被隐式转换放行',
    async (v) => {
      await expect(GLOBAL_PIPE.transform({ matchEnabled: v }, BODY_META)).rejects.toThrow(
        new BadRequestException(['matchEnabled 须为布尔值']),
      );
    },
  );

  it('缺失 matchEnabled → 400（契约：缺失/非布尔均 400）', async () => {
    await expect(GLOBAL_PIPE.transform({}, BODY_META)).rejects.toThrow(BadRequestException);
  });

  it('白名单外属性提交 → 400（forbidNonWhitelisted，M1 既有口径不回退）', async () => {
    await expect(
      GLOBAL_PIPE.transform({ matchEnabled: true, privacyLevel: 'PRIVATE' }, BODY_META),
    ).rejects.toThrow(BadRequestException);
  });
});
