import { Request, Response, NextFunction } from 'express';
import { eq, and } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { companies, users, userProjectAssignments, auditLogs } from '../db/schema.ts';
import { Permission, hasPermission } from '../lib/rbac.ts';
import { ensureCompanySeeded } from '../db/seed.ts';

export interface AppUser {
  id: number;
  uid: string;
  companyId: number;
  email: string;
  fullName: string;
  role: string;
  customPermissions: string[] | null;
  phone: string | null;
  isActive: boolean;
}

export interface AuthRequest extends Request {
  authUser?: AppUser;
  firebaseUid?: string;
}

export async function getOrCreateAppUser(
  uid: string,
  email: string,
  displayName?: string
): Promise<AppUser> {
  try {
    // Ensure default demo company exists and is seeded on first boot
    const company = await ensureCompanySeeded();

    const existing = await db
      .select()
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);

    if (existing.length > 0) {
      const u = existing[0];
      if (u.email !== email && email) {
        const updated = await db
          .update(users)
          .set({ email })
          .where(eq(users.id, u.id))
          .returning();
        return updated[0];
      }
      return u;
    }

    // Check if there are any non-demo real users yet; first real user gets SUPER_ADMIN
    const realUsers = await db
      .select()
      .from(users)
      .where(eq(users.companyId, company.id));

    const hasRealSuperAdmin = realUsers.some(
      (u) => u.role === 'SUPER_ADMIN' && !u.uid.startsWith('demo-')
    );
    const assignedRole = hasRealSuperAdmin ? 'PROJECT_MANAGER' : 'SUPER_ADMIN';
    const name = displayName?.trim() || email.split('@')[0] || 'Operations User';

    const inserted = await db
      .insert(users)
      .values({
        uid,
        companyId: company.id,
        email: email || `${uid}@buildpilot.local`,
        fullName: name,
        role: assignedRole,
        isActive: true,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email: email || `${uid}@buildpilot.local` },
      })
      .returning();

    return inserted[0];
  } catch (error) {
    console.error('Failed to synchronize user with database:', error);
    throw new Error('Authentication synchronization failed. Please try again.', { cause: error });
  }
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing authorization token' });
  }

  const token = authHeader.split('Bearer ')[1];
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUid = decoded.uid;
    const appUser = await getOrCreateAppUser(
      decoded.uid,
      decoded.email || '',
      decoded.name
    );

    if (!appUser.isActive) {
      return res.status(403).json({ error: 'Account is deactivated. Contact your Super Admin.' });
    }

    req.authUser = appUser;
    next();
  } catch (error) {
    console.error('Token verification failed:', error);
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired session token' });
  }
};

export const requirePermission = (permission: Permission) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const user = req.authUser;
    if (!user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (!hasPermission(user.role, permission, user.customPermissions)) {
      return res.status(403).json({
        error: `Access denied: role ${user.role} lacks required permission (${permission}).`,
      });
    }
    next();
  };
};

export async function getAuthorizedProjectIds(user: AppUser): Promise<number[] | null> {
  // Super Admin, Company Admin, Storekeeper, and Procurement Manager see all company projects
  if (
    user.role === 'SUPER_ADMIN' ||
    user.role === 'COMPANY_ADMIN' ||
    user.role === 'STOREKEEPER' ||
    user.role === 'PROCUREMENT_MANAGER'
  ) {
    return null; // null means unrestricted within company
  }
  const assignments = await db
    .select({ projectId: userProjectAssignments.projectId })
    .from(userProjectAssignments)
    .where(eq(userProjectAssignments.userId, user.id));

  // If a newly created Project Manager / Site Supervisor / Engineer has no explicit assignments yet,
  // allow viewing company projects until Super Admin restricts them, or return assigned IDs if present
  if (assignments.length === 0) {
    return null;
  }
  return assignments.map((a) => a.projectId);
}

export async function canAccessProject(user: AppUser, projectId: number): Promise<boolean> {
  const allowed = await getAuthorizedProjectIds(user);
  if (allowed === null) return true;
  return allowed.includes(projectId);
}

export async function logAudit(
  user: AppUser,
  action: string,
  entityType: string,
  entityId?: string | number | null,
  details?: Record<string, unknown>
) {
  try {
    await db.insert(auditLogs).values({
      companyId: user.companyId,
      userId: user.id,
      userEmail: user.email,
      action,
      entityType,
      entityId: entityId != null ? String(entityId) : null,
      details: details ?? null,
    });
  } catch (err) {
    console.error('Audit log write failed:', err);
  }
}

export async function getCompanyById(companyId: number) {
  const rows = await db.select().from(companies).where(eq(companies.id, companyId)).limit(1);
  return rows[0] ?? null;
}

export async function ensureProjectInCompany(companyId: number, projectId: number) {
  const { projects } = await import('../db/schema.ts');
  const rows = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.companyId, companyId)))
    .limit(1);
  return rows[0] ?? null;
}
