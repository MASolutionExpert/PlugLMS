import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth-guard';
import { prisma } from '@/lib/prisma';

/** GET /api/roles — roles with their permissions (users.manage only) */
export async function GET(request: NextRequest) {
  const guard = authorize(request, 'users.manage');
  if (!guard.ok) return guard.response;

  const roles = await prisma.role.findMany({
    orderBy: { id: 'asc' },
    include: { rolePermissions: { include: { permission: true } } },
  });

  return NextResponse.json({
    items: roles.map((role) => ({
      id: role.id,
      name: role.name,
      nameFa: role.nameFa,
      isSystem: role.isSystem,
      permissions: role.rolePermissions.map((rp) => rp.permission.name),
    })),
  });
}
