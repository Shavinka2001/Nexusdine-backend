import { UserRole } from '@prisma/client';

export interface JwtPayload {
  sub: string;
  email: string;
  /** Null for platform SUPER_ADMIN */
  tenantId: string | null;
  branchId: string | null;
  role: UserRole;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  /**
   * Restaurant tenant id. Empty string for platform SUPER_ADMIN
   * (no tenant) — restaurant controllers must not be used in that case.
   */
  tenantId: string;
  branchId: string | null;
  role: UserRole;
  firstName: string;
  lastName: string;
  isActive: boolean;
}
