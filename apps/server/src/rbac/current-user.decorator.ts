import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { JwtPayload } from '@pluglms/shared';

/** Decorator to access the current user from the token */
export const CurrentUser = createParamDecorator(
  (data: unknown, ctx: ExecutionContext): JwtPayload => {
    const request = ctx.switchToHttp().getRequest();
    return request.user as JwtPayload;
  },
);
