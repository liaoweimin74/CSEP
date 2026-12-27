import { Module } from '@nestjs/common';
import { AssistantController } from './assistant.controller';
import { AssistantService } from './assistant.service';

/**
 * F14：学生 AI 求职助手（P19 悬浮球，F14-01 ~ F14-03）。
 * PrismaService 由 PrismaModule 全局提供；AI 网关配置复用 F11 的 aiChat* 配置键。
 */
@Module({
  controllers: [AssistantController],
  providers: [AssistantService],
})
export class AssistantModule {}
