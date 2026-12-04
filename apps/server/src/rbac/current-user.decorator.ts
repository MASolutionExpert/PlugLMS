import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { JwtPayload } from '@pluglms/shared';

/** دکوراتور دسترسی به کاربر جاری از توکن */
export const CurrentUser = createParamDecorator(
  (data: unknown, ctx: ExecutionContext): JwtPayload => {
    const request = ctx.switchToHttp().getRequest();
    return request.user as JwtPayload;
  },
);
