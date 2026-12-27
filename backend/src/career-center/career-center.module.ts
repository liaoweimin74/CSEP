import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { CareerCenterController } from './career-center.controller';
import { CareerCenterService } from './career-center.service';

/**
 * F12 全员就业指导（P17 就业指导中心）：
 * - F12-01：分年级（培养阶段）指导内容聚合，汇聚指导文章/资料清单/课程入口/趋势报告入口（F11/F12-03）；
 * - F12-02：课程/资料推荐——复用 F13 课程与 StudentInterestTag，按专业/学院/年级/兴趣标签规则排序（无 AI）。
 */
@Module({
  imports: [PrismaModule],
  controllers: [CareerCenterController],
  providers: [CareerCenterService],
})
export class CareerCenterModule {}
