import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { CourseAuditService } from './course-audit.service';
import { CourseAdminController } from './course-admin.controller';
import { CourseService } from './course.service';
import { CourseStatsService } from './course-stats.service';
import { CourseStudentController } from './course-student.controller';
import { CourseStudentService } from './course-student.service';

/**
 * F13 培训课程管理：
 * - F13-01/F13-02/F13-04：P49 课程管理（就业办）：课程 CRUD/上下架留痕、分类字典、兴趣统计 + Excel 导出；
 * - F13-03：P18 课程中心（学生）：定向浏览/收藏/限额报名/兴趣标签 + 行为埋点。
 */
@Module({
  imports: [PrismaModule],
  controllers: [CourseAdminController, CourseStudentController],
  providers: [CourseService, CourseStudentService, CourseStatsService, CourseAuditService],
})
export class CourseModule {}
