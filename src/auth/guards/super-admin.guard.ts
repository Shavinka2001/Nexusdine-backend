import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { AuthenticatedUser } from '../types/jwt-payload';

/**
 * Strict platform gate — only SUPER_ADMIN may proceed.
 * Use with JwtAuthGuard; does not rely on @Roles metadata.
 */
@Injectable()
export class SuperAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser }>();
    const user = request.user;

    if (!user) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Authenticated Super Admin required',
      });
    }

    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Super Admin access only',
      });
    }

    return true;
  }
}
