import { Module } from '@nestjs/common';
import { EnterpriseController } from './enterprise.controller';
import { EnterpriseService } from './enterprise.service';
import { MinioStorageService } from './minio-storage.service';

/**
 * EnterpriseModule（T05 企业注册认证全流程）：
 * - 企业注册（营业执照上传 MinIO + 提交待审核）
 * - 就业办审核（通过/驳回 + 理由）
 * - 企业端认证状态自查
 */
@Module({
  controllers: [EnterpriseController],
  providers: [EnterpriseService, MinioStorageService],
  exports: [EnterpriseService, MinioStorageService],
})
export class EnterpriseModule {}
