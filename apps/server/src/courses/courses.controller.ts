import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { CoursesService } from './courses.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequirePermissions } from '../rbac/permissions.decorator';
import { CurrentUser } from '../rbac/current-user.decorator';
import { JwtPayload } from '@pluglms/shared';
import { AddParticipantsDto, CreateCourseDto, RequestJoinLinkDto, UpdateCourseDto } from './dto/courses.dto';

@Controller('courses')
@UseGuards(JwtAuthGuard)
export class CoursesController {
  constructor(private readonly courses: CoursesService) {}

  @Get()
  @RequirePermissions('courses.view')
  list(
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('status') status?: string,
    @CurrentUser() viewer?: JwtPayload,
  ) {
    return this.courses.list({
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
      status,
      viewer: viewer ? { roles: viewer.roles, phone: viewer.phone, userId: viewer.sub } : undefined,
    });
  }

  @Post()
  @RequirePermissions('courses.manage')
  create(@Body() dto: CreateCourseDto, @CurrentUser() actor: JwtPayload) {
    return this.courses.create({ ...dto, actorId: actor.sub });
  }

  @Get(':id')
  @RequirePermissions('courses.view')
  get(@Param('id', ParseIntPipe) id: number, @CurrentUser() viewer: JwtPayload) {
    return this.courses.get(id, { roles: viewer.roles, userId: viewer.sub });
  }

  @Put(':id')
  @RequirePermissions('courses.manage')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCourseDto, @CurrentUser() actor: JwtPayload) {
    return this.courses.update(id, { ...dto, actorId: actor.sub });
  }

  /** Provision/refresh the PlugNmeet room and mark the course active. */
  @Post(':id/activate')
  @RequirePermissions('courses.manage')
  activate(@Param('id', ParseIntPipe) id: number, @CurrentUser() actor: JwtPayload) {
    return this.courses.activate(id, actor.sub);
  }

  /** Add participants by phone (single, comma/newline separated, or array). */
  @Post(':id/participants')
  @RequirePermissions('participants.manage', 'courses.manage')
  addParticipants(@Param('id', ParseIntPipe) id: number, @Body() dto: AddParticipantsDto, @CurrentUser() actor: JwtPayload) {
    return this.courses.addParticipants(id, dto, actor.sub);
  }

  @Get(':id/participants')
  @RequirePermissions('courses.manage', 'participants.manage')
  listParticipants(@Param('id', ParseIntPipe) id: number) {
    return this.courses.listParticipants(id);
  }

  @Delete(':id/participants/:userId')
  @RequirePermissions('participants.manage', 'courses.manage')
  removeParticipant(
    @Param('id', ParseIntPipe) id: number,
    @Param('userId', ParseIntPipe) userId: number,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.courses.removeParticipant(id, userId, actor.sub);
  }

  /**
   * Participant endpoint (any authenticated user): request their personal join link for a course.
   * Gated by phone enrollment inside the service, not by an admin permission.
   */
  @Post(':id/join-link')
  requestJoinLink(@Param('id', ParseIntPipe) id: number, @Body() dto: RequestJoinLinkDto) {
    return this.courses.requestJoinLink(id, dto.phone);
  }

  /**
   * Public entry: enter a course with a per-phone access token and receive a PlugNmeet join token.
   * Not JWT-guarded — access is by the single-use token bound to an enrolled phone.
   */
  @Post(':id/enter')
  enter(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { token?: string; name?: string },
  ) {
    if (!body?.token) throw new BadRequestException('توکن ورود الزامی است');
    return this.courses.enter(id, body.token, body.name);
  }
}
