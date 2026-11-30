export type UserRole =
  | 'SUPER_ADMIN'
  | 'COMPANY_ADMIN'
  | 'PROJECT_MANAGER'
  | 'SITE_SUPERVISOR'
  | 'STOREKEEPER'
  | 'PROCUREMENT_MANAGER'
  | 'ENGINEER';

export type Permission =
  | 'projects:read'
  | 'projects:write'
  | 'users:manage'
  | 'documents:read'
  | 'documents:write'
  | 'documents:verify'
  | 'boq:write'
  | 'wo:write'
  | 'schedule:write'
  | 'inventory:read'
  | 'inventory:transact'
  | 'inventory:adjust'
  | 'procurement:read'
  | 'procurement:request'
  | 'procurement:approve'
  | 'procurement:receive'
  | 'suppliers:write'
  | 'site:update'
  | 'finance:read'
  | 'finance:write'
  | 'ai:supervisor'
  | 'reports:export';

export const ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: 'Super Admin',
  COMPANY_ADMIN: 'Company Admin',
  PROJECT_MANAGER: 'Project Manager',
  SITE_SUPERVISOR: 'Site Supervisor',
  STOREKEEPER: 'Storekeeper / Inventory',
  PROCUREMENT_MANAGER: 'Procurement Manager',
  ENGINEER: 'Engineer / Technical',
};

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  SUPER_ADMIN: [
    'projects:read',
    'projects:write',
    'users:manage',
    'documents:read',
    'documents:write',
    'documents:verify',
    'boq:write',
    'wo:write',
    'schedule:write',
    'inventory:read',
    'inventory:transact',
    'inventory:adjust',
    'procurement:read',
    'procurement:request',
    'procurement:approve',
    'procurement:receive',
    'suppliers:write',
    'site:update',
    'finance:read',
    'finance:write',
    'ai:supervisor',
    'reports:export',
  ],
  COMPANY_ADMIN: [
    'projects:read',
    'projects:write',
    'users:manage',
    'documents:read',
    'documents:write',
    'documents:verify',
    'boq:write',
    'wo:write',
    'schedule:write',
    'inventory:read',
    'inventory:transact',
    'inventory:adjust',
    'procurement:read',
    'procurement:request',
    'procurement:approve',
    'procurement:receive',
    'suppliers:write',
    'site:update',
    'finance:read',
    'finance:write',
    'ai:supervisor',
    'reports:export',
  ],
  PROJECT_MANAGER: [
    'projects:read',
    'projects:write',
    'documents:read',
    'documents:write',
    'documents:verify',
    'boq:write',
    'wo:write',
    'schedule:write',
    'inventory:read',
    'procurement:read',
    'procurement:request',
    'procurement:approve',
    'site:update',
    'finance:read',
    'finance:write',
    'ai:supervisor',
    'reports:export',
  ],
  SITE_SUPERVISOR: [
    'projects:read',
    'documents:read',
    'inventory:read',
    'inventory:transact',
    'procurement:request',
    'site:update',
    'ai:supervisor',
  ],
  STOREKEEPER: [
    'projects:read',
    'inventory:read',
    'inventory:transact',
    'inventory:adjust',
    'procurement:read',
    'procurement:receive',
    'ai:supervisor',
  ],
  PROCUREMENT_MANAGER: [
    'projects:read',
    'documents:read',
    'inventory:read',
    'procurement:read',
    'procurement:request',
    'procurement:receive',
    'suppliers:write',
    'finance:read',
    'ai:supervisor',
    'reports:export',
  ],
  ENGINEER: [
    'projects:read',
    'documents:read',
    'documents:write',
    'documents:verify',
    'boq:write',
    'schedule:write',
    'inventory:read',
    'site:update',
    'ai:supervisor',
    'reports:export',
  ],
};

export function getEffectivePermissions(
  role: string,
  customPermissions?: string[] | null
): Set<Permission> {
  if (customPermissions && customPermissions.length > 0) {
    return new Set(customPermissions as Permission[]);
  }
  const normalized = (role as UserRole) in ROLE_PERMISSIONS ? (role as UserRole) : 'PROJECT_MANAGER';
  return new Set(ROLE_PERMISSIONS[normalized]);
}

export function hasPermission(
  role: string,
  permission: Permission,
  customPermissions?: string[] | null
): boolean {
  return getEffectivePermissions(role, customPermissions).has(permission);
}
