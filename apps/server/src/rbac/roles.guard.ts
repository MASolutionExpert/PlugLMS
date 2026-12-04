import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from './permissions.decorator';
import { JwtPayload } from '@pluglms/shared';

/**
 * گارد دوم: بررسی پرمیشن‌های موردنیاز اندپوینت.
 * سوپر ادمین همیشه دسترسی کامل دارد.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const { user } = context.switchToHttp().getRequest();
    const payload = user as JwtPayload;
    if (!payload) throw new ForbiddenException('احراز هویت لازم است');

    // سوپر ادمین دسترسی کامل دارد
    if (payload.roles?.includes('SUPER_ADMIN')) return true;

    const has = required.every((p) => payload.permissions?.includes(p));
    if (!has) throw new ForbiddenException('دسترسی کافی ندارید');
    return true;
  }
}
