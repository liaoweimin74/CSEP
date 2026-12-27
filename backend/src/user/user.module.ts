import { Global, Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UserService } from './user.service';

/**
 * UserModule：用户基础查询（供 AuthModule 及后续任务复用）。
 * Global 导出 PrismaService，避免每个业务模块重复 import PrismaModule。
 */
@Global()
@Module({
  providers: [PrismaService, UserService],
  exports: [UserService, PrismaService],
})
export class UserModule {}
