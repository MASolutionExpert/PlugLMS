import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequirePermissions } from '../rbac/permissions.decorator';
import { CurrentUser } from '../rbac/current-user.decorator';
import { UseGuards } from '@nestjs/common';
import { JwtPayload } from '@pluglms/shared';
import { CreateUserDto, UpdateUserDto } from './dto/users.dto';

@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermissions('users.manage')
  list(@Query('page') page?: string, @Query('pageSize') pageSize?: string, @Query('role') role?: string, @Query('search') search?: string) {
    return this.users.list({
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
      role,
      search,
    });
  }

  @Get(':id')
  @RequirePermissions('users.manage')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.users.get(id);
  }

  @Post()
  @RequirePermissions('users.manage')
  create(@Body() dto: CreateUserDto, @CurrentUser() actor: JwtPayload) {
    return this.users.create({ ...dto, actorId: actor.sub });
  }

  @Put(':id')
  @RequirePermissions('users.manage')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateUserDto, @CurrentUser() actor: JwtPayload) {
    return this.users.update(id, { ...dto, actorId: actor.sub });
  }

  @Put(':id/roles/:role')
  @RequirePermissions('users.manage', 'roles.manage')
  assignRole(@Param('id', ParseIntPipe) id: number, @Param('role') role: string, @CurrentUser() actor: JwtPayload) {
    return this.users.assignRole(id, role, actor.sub);
  }
}
