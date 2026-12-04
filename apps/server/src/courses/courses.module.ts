import { Module } from '@nestjs/common';
import { CoursesController } from './courses.controller';
import { CoursesService } from './courses.service';

/**
 * Phase 2 — Courses and participants.
 * PrismaService and AuditService are global; the PlugNmeet client is provided by PlugnmeetModule.
 */
@Module({
  controllers: [CoursesController],
  providers: [CoursesService],
})
export class CoursesModule {}
