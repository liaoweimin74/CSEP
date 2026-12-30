import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AccountListQueryDto } from './account.dto';

/**
 * AccountListQueryDto 查询参数转换校验：
 * query string 到达时均为字符串，page/pageSize 须经 @Type(() => Number)
 * 显式转换后才能通过 @IsInt 校验（回归防护：隐式转换依赖 design:type，
 * 无类型注解字段编译为 Object 会导致转换失效、接口 400）。
 */
describe('AccountListQueryDto', () => {
  const transform = (raw: Record<string, unknown>) =>
    plainToInstance(AccountListQueryDto, raw, { enableImplicitConversion: true });

  it('字符串分页参数转换为数字并通过校验', async () => {
    const dto = transform({ page: '2', pageSize: '20', keyword: '张' });
    expect(dto.page).toBe(2);
    expect(dto.pageSize).toBe(20);
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('缺省时使用默认分页并通过校验', async () => {
    const dto = transform({});
    expect(dto.page).toBe(1);
    expect(dto.pageSize).toBe(10);
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('越界分页参数仍拒绝（page=0、pageSize=101）', async () => {
    const errors = await validate(transform({ page: '0', pageSize: '101' }));
    const fields = new Set(errors.map((e) => e.property));
    expect(fields).toContain('page');
    expect(fields).toContain('pageSize');
  });
});
