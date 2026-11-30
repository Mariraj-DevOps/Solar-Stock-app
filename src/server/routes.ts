import express, { Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { eq, and, desc, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  companies,
  users,
  userProjectAssignments,
  projects,
  projectDocuments,
  workOrders,
  boqItems,
  materials,
  warehouses,
  stockBalances,
  stockTransactions,
  suppliers,
  purchaseRequisitions,
  purchaseOrders,
  purchaseOrderItems,
  goodsReceipts,
  projectPhases,
  tasks,
  taskMaterialRequirements,
  workers,
  progressUpdates,
  expenses,
  notifications,
  auditLogs,
} from '../db/schema.ts';
import {
  AuthRequest,
  requireAuth,
  requirePermission,
  getAuthorizedProjectIds,
  canAccessProject,
  logAudit,
  getCompanyById,
  ensureProjectInCompany,
} from '../middleware/auth.ts';
import { getEffectivePermissions, ROLE_LABELS } from '../lib/rbac.ts';
import {
  calculateMaterialForecast,
  analyzeScheduleImpact,
  refreshAutomatedAlerts,
} from './mrp-engine.ts';
import { analyzeConstructionDocument, runAiSupervisorChat, runAiQuick } from './gemini.ts';
import { storageAdapter, getExternalAdapterStatus } from './adapters.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

export function createApiRouter() {
  const router = express.Router();

  // All API routes require verified Firebase Auth token
  router.use(requireAuth);

  // 1. Current user profile, company, permissions & adapters
  router.get('/me', async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const company = await getCompanyById(user.companyId);
      const permissions = Array.from(getEffectivePermissions(user.role, user.customPermissions));
      res.json({
        user,
        company,
        permissions,
        roleLabels: ROLE_LABELS,
        adapters: getExternalAdapterStatus(),
      });
    } catch (error) {
      console.error('GET /api/me failed:', error);
      res.status(500).json({ error: 'Failed to load user profile' });
    }
  });

  // 1b. Company profile & white-label branding (name, colour, logo)
  router.patch('/company', requirePermission('users:manage'), async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const MAX_LOGO_CHARS = 400_000; // ~300 KB image as a data URL
      const schema = z.object({
        name: z.string().trim().min(2).max(80),
        brandColor: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .nullable(),
        logoUrl: z
          .string()
          .max(MAX_LOGO_CHARS)
          .refine(
            (v) => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) || /^\/assets\/[\w./-]+$/.test(v),
            'Logo must be a PNG, JPG or WebP image'
          )
          .nullable(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'Check the company name (2–80 letters), colour, and logo (PNG/JPG/WebP under 300 KB).',
        });
      }
      const [updated] = await db
        .update(companies)
        .set({
          name: parsed.data.name,
          brandColor: parsed.data.brandColor,
          logoUrl: parsed.data.logoUrl,
        })
        .where(eq(companies.id, user.companyId))
        .returning();
      if (!updated) return res.status(404).json({ error: 'Company not found' });
      await logAudit(user, 'UPDATE_COMPANY_BRANDING', 'company', updated.id, {
        name: updated.name,
        brandColor: updated.brandColor,
        logoChanged: true,
      });
      res.json(updated);
    } catch (error) {
      console.error('PATCH /api/company failed:', error);
      res.status(500).json({ error: 'Failed to save company settings' });
    }
  });

  // 2. Company-wide Executive Admin Dashboard (100% live PostgreSQL data)
  router.get('/dashboard', async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const allowedIds = await getAuthorizedProjectIds(user);

      const [
        allProjects,
        allMaterials,
        allBalances,
        allPos,
        allPoItems,
        allReqs,
        allTasks,
        allNotifs,
        allTx,
        allAudits,
        allExpenses,
        allSuppliers,
      ] = await Promise.all([
        db.select().from(projects).where(eq(projects.companyId, user.companyId)),
        db.select().from(materials).where(eq(materials.companyId, user.companyId)),
        db.select().from(stockBalances).where(eq(stockBalances.companyId, user.companyId)),
        db.select().from(purchaseOrders).where(eq(purchaseOrders.companyId, user.companyId)),
        db.select().from(purchaseOrderItems),
        db.select().from(purchaseRequisitions).where(eq(purchaseRequisitions.companyId, user.companyId)),
        db.select().from(tasks).where(eq(tasks.companyId, user.companyId)),
        db
          .select()
          .from(notifications)
          .where(eq(notifications.companyId, user.companyId))
          .orderBy(desc(notifications.createdAt))
          .limit(20),
        db
          .select()
          .from(stockTransactions)
          .where(eq(stockTransactions.companyId, user.companyId))
          .orderBy(desc(stockTransactions.createdAt))
          .limit(30),
        db
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.companyId, user.companyId))
          .orderBy(desc(auditLogs.createdAt))
          .limit(12),
        db.select().from(expenses).where(eq(expenses.companyId, user.companyId)),
        db.select().from(suppliers).where(eq(suppliers.companyId, user.companyId)),
      ]);

      const scopedProjects = allowedIds
        ? allProjects.filter((p) => allowedIds.includes(p.id))
        : allProjects;
      const scopedSet = new Set(scopedProjects.map((p) => p.id));

      const today = new Date().toISOString().slice(0, 10);
      const in45Days = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10);

      const forecasts = (await calculateMaterialForecast(user.companyId)).filter((f) =>
        scopedSet.has(f.projectId)
      );

      const matMap = new Map(allMaterials.map((m) => [m.id, m]));
      const inventoryValuation = allBalances.reduce((sum, b) => {
        const m = matMap.get(b.materialId);
        return sum + b.physicalQty * (m?.standardCost ?? 0);
      }, 0);

      const lowStockCount = allBalances.filter((b) => {
        const m = matMap.get(b.materialId);
        return m && Math.max(0, b.physicalQty - b.reservedQty) < m.safetyStock;
      }).length;

      const criticalShortages = forecasts.filter((f) => f.status === 'CRITICAL_SHORTAGE');
      const scopedPos = allPos.filter((po) => scopedSet.has(po.projectId));
      const pendingPos = scopedPos.filter((po) =>
        ['APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'OVERDUE'].includes(po.status)
      );
      const overduePos = scopedPos.filter(
        (po) =>
          po.status === 'OVERDUE' ||
          (['APPROVED', 'SENT', 'PARTIALLY_RECEIVED'].includes(po.status) &&
            po.expectedDeliveryDate < today)
      );
      const pendingApprovals = allReqs.filter(
        (r) => scopedSet.has(r.projectId) && r.status === 'PENDING_APPROVAL'
      ).length;

      const scopedTasks = allTasks.filter((t) => scopedSet.has(t.projectId));
      const upcomingMilestones = scopedTasks
        .filter((t) => t.isMilestone && t.status !== 'COMPLETED')
        .sort((a, b) => a.plannedEndDate.localeCompare(b.plannedEndDate))
        .slice(0, 6)
        .map((t) => ({
          id: t.id,
          taskCode: t.taskCode,
          name: t.name,
          projectName: scopedProjects.find((p) => p.id === t.projectId)?.name ?? '',
          projectId: t.projectId,
          plannedEndDate: t.plannedEndDate,
          progressPct: t.progressPct,
          status: t.status,
        }));

      // Charts data derived strictly from database rows
      const projectProgressChart = scopedProjects.map((p) => {
        const pTasks = scopedTasks.filter((t) => t.projectId === p.id);
        const avgProgress =
          pTasks.length > 0
            ? Math.round(pTasks.reduce((s, t) => s + t.progressPct, 0) / pTasks.length)
            : 0;
        const budgetUsedPct = p.budget > 0 ? Math.round((p.actualSpend / p.budget) * 100) : 0;
        return {
          name: p.projectCode,
          fullName: p.name,
          progressPct: avgProgress,
          budgetUsedPct,
          status: p.status,
          deadline: p.plannedCompletionDate,
        };
      });

      const materialDemandChart = forecasts.slice(0, 7).map((f) => ({
        material: f.materialCode,
        fullName: f.materialName,
        available: f.availableStock,
        incoming: f.incomingStock,
        required: f.remainingRequirement,
        shortage: f.projectedShortage,
        unit: f.unit,
      }));

      const supMap = new Map(allSuppliers.map((s) => [s.id, s.companyName]));
      const procurementBySupplierMap = new Map<string, number>();
      for (const po of scopedPos) {
        const sName = supMap.get(po.supplierId) ?? 'Other';
        const shortName = sName.split(' ').slice(0, 2).join(' ');
        procurementBySupplierMap.set(
          shortName,
          (procurementBySupplierMap.get(shortName) ?? 0) + po.totalAmount
        );
      }
      const procurementChart = Array.from(procurementBySupplierMap.entries()).map(
        ([supplier, amount]) => ({ supplier, amount: Math.round(amount) })
      );

      const poItemCounts = new Map<number, number>();
      for (const item of allPoItems) {
        poItemCounts.set(item.purchaseOrderId, (poItemCounts.get(item.purchaseOrderId) ?? 0) + 1);
      }

      res.json({
        kpis: {
          totalProjects: scopedProjects.length,
          activeProjects: scopedProjects.filter((p) => p.status === 'ACTIVE').length,
          delayedProjects: scopedProjects.filter((p) => p.status === 'DELAYED').length,
          approachingDeadline: scopedProjects.filter(
            (p) =>
              p.status !== 'COMPLETED' &&
              p.status !== 'ARCHIVED' &&
              p.plannedCompletionDate <= in45Days
          ).length,
          inventoryValuation: Math.round(inventoryValuation),
          lowStockItems: lowStockCount,
          criticalShortages: criticalShortages.length,
          pendingPurchaseOrders: pendingPos.length,
          overdueDeliveries: overduePos.length,
          pendingApprovals,
          totalProcurementSpend: Math.round(
            scopedPos.reduce((s, p) => s + p.totalAmount, 0) +
              allExpenses
                .filter((e) => scopedSet.has(e.projectId))
                .reduce((s, e) => s + e.amount, 0)
          ),
        },
        projects: scopedProjects,
        criticalShortages: criticalShortages.slice(0, 6),
        upcomingMilestones,
        alerts: allNotifs.filter((n) => !n.projectId || scopedSet.has(n.projectId)).slice(0, 8),
        recentTransactions: allTx.slice(0, 8).map((tx) => ({
          ...tx,
          materialName: matMap.get(tx.materialId)?.name ?? 'Material',
          unit: matMap.get(tx.materialId)?.unit ?? '',
        })),
        recentAudit: allAudits,
        charts: {
          projectProgress: projectProgressChart,
          materialDemand: materialDemandChart,
          procurement: procurementChart,
        },
      });
    } catch (error) {
      console.error('GET /api/dashboard failed:', error);
      res.status(500).json({ error: 'Failed to compute company dashboard metrics' });
    }
  });

  // 3. Projects CRUD & Complete 14-Tab Project Workspace
  router.get('/projects', async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const allowedIds = await getAuthorizedProjectIds(user);
      const allProjects = await db
        .select()
        .from(projects)
        .where(eq(projects.companyId, user.companyId))
        .orderBy(desc(projects.createdAt));

      const scoped = allowedIds ? allProjects.filter((p) => allowedIds.includes(p.id)) : allProjects;
      const allTasks = await db.select().from(tasks).where(eq(tasks.companyId, user.companyId));

      const enriched = scoped.map((p) => {
        const pTasks = allTasks.filter((t) => t.projectId === p.id);
        const progressPct =
          pTasks.length > 0
            ? Math.round(pTasks.reduce((s, t) => s + t.progressPct, 0) / pTasks.length)
            : 0;
        const delayedTaskCount = pTasks.filter((t) => t.status === 'DELAYED').length;
        return { ...p, progressPct, taskCount: pTasks.length, delayedTaskCount };
      });
      res.json(enriched);
    } catch (error) {
      console.error('GET /api/projects failed:', error);
      res.status(500).json({ error: 'Failed to load projects' });
    }
  });

  const createProjectSchema = z.object({
    name: z.string().min(2),
    clientName: z.string().min(2),
    clientContact: z.string().optional(),
    description: z.string().optional(),
    buildingType: z.string().default('Commercial'),
    buildingAreaSqft: z.coerce.number().min(0).default(0),
    numFloors: z.coerce.number().int().min(1).default(1),
    budget: z.coerce.number().min(0).default(0),
    managerName: z.string().optional(),
    assignedEngineers: z.string().optional(),
    assignedSupervisors: z.string().optional(),
    siteAddress: z.string().min(3),
    latitude: z.coerce.number().optional(),
    longitude: z.coerce.number().optional(),
    startDate: z.string().min(8),
    plannedCompletionDate: z.string().min(8),
    workOrderRef: z.string().optional(),
    status: z.string().default('PLANNING'),
  });

  router.post(
    '/projects',
    requirePermission('projects:write'),
    async (req: AuthRequest, res: Response) => {
      try {
        const parsed = createProjectSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ error: 'Invalid project payload', details: parsed.error.flatten() });
        }
        const user = req.authUser!;
        const code = `PRJ-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 900))}`;
        const [created] = await db
          .insert(projects)
          .values({
            companyId: user.companyId,
            projectCode: code,
            ...parsed.data,
            latitude: parsed.data.latitude ?? 13.0827,
            longitude: parsed.data.longitude ?? 80.2707,
            isDemo: false,
          })
          .returning();

        // Automatically create a dedicated project site store warehouse
        await db.insert(warehouses).values({
          companyId: user.companyId,
          projectId: created.id,
          code: `WH-${code}`,
          name: `${created.name} — Site Store`,
          warehouseType: 'SITE_STORE',
          locationAddress: created.siteAddress,
          storekeeperName: user.fullName,
        });

        await logAudit(user, 'CREATE_PROJECT', 'project', created.id, { projectCode: code, name: created.name });
        res.status(201).json(created);
      } catch (error) {
        console.error('POST /api/projects failed:', error);
        res.status(500).json({ error: 'Failed to create project' });
      }
    }
  );

  router.patch(
    '/projects/:id',
    requirePermission('projects:write'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const id = Number(req.params.id);
        const existing = await ensureProjectInCompany(user.companyId, id);
        if (!existing) return res.status(404).json({ error: 'Project not found' });

        const updateSchema = z.object({
          status: z.string().optional(),
          plannedCompletionDate: z.string().optional(),
          actualCompletionDate: z.string().nullable().optional(),
          budget: z.coerce.number().optional(),
          managerName: z.string().optional(),
          siteAddress: z.string().optional(),
          latitude: z.coerce.number().optional(),
          longitude: z.coerce.number().optional(),
        });
        const parsed = updateSchema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid update data' });

        const [updated] = await db
          .update(projects)
          .set(parsed.data)
          .where(and(eq(projects.id, id), eq(projects.companyId, user.companyId)))
          .returning();

        await logAudit(user, 'UPDATE_PROJECT', 'project', id, parsed.data);
        res.json(updated);
      } catch (error) {
        console.error('PATCH /api/projects/:id failed:', error);
        res.status(500).json({ error: 'Failed to update project' });
      }
    }
  );

  router.get('/projects/:id/workspace', async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const projectId = Number(req.params.id);
      if (!(await canAccessProject(user, projectId))) {
        return res.status(403).json({ error: 'Access denied: you are not assigned to this project.' });
      }
      const project = await ensureProjectInCompany(user.companyId, projectId);
      if (!project) return res.status(404).json({ error: 'Project not found' });

      const [
        docs,
        wos,
        boq,
        phases,
        projectTasks,
        taskReqs,
        projWarehouses,
        allMaterials,
        allSuppliers,
        balances,
        txs,
        reqs,
        pos,
        poItemsAll,
        workforce,
        updates,
        projExpenses,
        projAlerts,
        forecast,
        scheduleImpact,
      ] = await Promise.all([
        db.select().from(projectDocuments).where(eq(projectDocuments.projectId, projectId)).orderBy(desc(projectDocuments.createdAt)),
        db.select().from(workOrders).where(eq(workOrders.projectId, projectId)).orderBy(desc(workOrders.revisionNumber)),
        db.select().from(boqItems).where(eq(boqItems.projectId, projectId)).orderBy(boqItems.itemCode),
        db.select().from(projectPhases).where(eq(projectPhases.projectId, projectId)).orderBy(projectPhases.sequenceOrder),
        db.select().from(tasks).where(eq(tasks.projectId, projectId)).orderBy(tasks.plannedStartDate),
        db.select().from(taskMaterialRequirements).where(eq(taskMaterialRequirements.projectId, projectId)),
        db.select().from(warehouses).where(eq(warehouses.companyId, user.companyId)),
        db.select().from(materials).where(eq(materials.companyId, user.companyId)),
        db.select().from(suppliers).where(eq(suppliers.companyId, user.companyId)),
        db.select().from(stockBalances).where(eq(stockBalances.projectId, projectId)),
        db.select().from(stockTransactions).where(eq(stockTransactions.projectId, projectId)).orderBy(desc(stockTransactions.createdAt)).limit(40),
        db.select().from(purchaseRequisitions).where(eq(purchaseRequisitions.projectId, projectId)).orderBy(desc(purchaseRequisitions.createdAt)),
        db.select().from(purchaseOrders).where(eq(purchaseOrders.projectId, projectId)).orderBy(desc(purchaseOrders.createdAt)),
        db.select().from(purchaseOrderItems),
        db.select().from(workers).where(eq(workers.projectId, projectId)),
        db.select().from(progressUpdates).where(eq(progressUpdates.projectId, projectId)).orderBy(desc(progressUpdates.createdAt)),
        db.select().from(expenses).where(eq(expenses.projectId, projectId)).orderBy(desc(expenses.expenseDate)),
        db.select().from(notifications).where(eq(notifications.projectId, projectId)).orderBy(desc(notifications.createdAt)),
        calculateMaterialForecast(user.companyId, projectId),
        analyzeScheduleImpact(projectId),
      ]);

      const matMap = new Map(allMaterials.map((m) => [m.id, m]));
      const supMap = new Map(allSuppliers.map((s) => [s.id, s]));
      const whMap = new Map(projWarehouses.map((w) => [w.id, w]));

      const enrichedPos = pos.map((po) => ({
        ...po,
        supplierName: supMap.get(po.supplierId)?.companyName ?? 'Supplier',
        items: poItemsAll
          .filter((i) => i.purchaseOrderId === po.id)
          .map((i) => ({
            ...i,
            materialName: matMap.get(i.materialId)?.name ?? 'Material',
            materialCode: matMap.get(i.materialId)?.materialCode ?? '',
            pendingQty: Math.max(0, i.orderedQty - i.receivedQty),
          })),
      }));

      const enrichedBalances = balances.map((b) => {
        const m = matMap.get(b.materialId);
        const w = whMap.get(b.warehouseId);
        const incoming = enrichedPos
          .filter((po) => ['APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'OVERDUE'].includes(po.status))
          .flatMap((po) => po.items)
          .filter((item) => item.materialId === b.materialId)
          .reduce((s, item) => s + item.pendingQty, 0);
        return {
          ...b,
          materialCode: m?.materialCode ?? '',
          materialName: m?.name ?? 'Unknown',
          category: m?.category ?? '',
          unit: m?.unit ?? '',
          standardCost: m?.standardCost ?? 0,
          safetyStock: m?.safetyStock ?? 0,
          warehouseName: w?.name ?? 'Site Store',
          availableQty: Math.max(0, b.physicalQty - b.reservedQty),
          incomingQty: incoming,
        };
      });

      const enrichedReqs = reqs.map((r) => ({
        ...r,
        materialName: matMap.get(r.materialId)?.name ?? 'Material',
        materialCode: matMap.get(r.materialId)?.materialCode ?? '',
        supplierName: r.supplierId ? supMap.get(r.supplierId)?.companyName ?? null : null,
      }));

      res.json({
        project,
        scheduleImpact,
        documents: docs,
        workOrders: wos,
        boqItems: boq.map((b) => ({
          ...b,
          materialName: b.materialId ? matMap.get(b.materialId)?.name ?? null : null,
        })),
        phases,
        tasks: projectTasks,
        taskMaterialRequirements: taskReqs.map((tr) => ({
          ...tr,
          materialName: matMap.get(tr.materialId)?.name ?? '',
          unit: matMap.get(tr.materialId)?.unit ?? '',
        })),
        forecast,
        warehouses: projWarehouses.filter((w) => w.projectId === projectId || w.projectId === null),
        stockBalances: enrichedBalances,
        stockTransactions: txs.map((t) => ({
          ...t,
          materialName: matMap.get(t.materialId)?.name ?? '',
          unit: matMap.get(t.materialId)?.unit ?? '',
          warehouseName: whMap.get(t.warehouseId)?.name ?? '',
        })),
        purchaseRequisitions: enrichedReqs,
        purchaseOrders: enrichedPos,
        suppliers: allSuppliers,
        materials: allMaterials,
        workforce,
        progressUpdates: updates,
        expenses: projExpenses,
        alerts: projAlerts,
      });
    } catch (error) {
      console.error('GET /api/projects/:id/workspace failed:', error);
      res.status(500).json({ error: 'Failed to load project workspace' });
    }
  });

  // 4. Document Upload + Gemini AI Document Extraction + Human Verification
  router.post(
    '/projects/:id/documents',
    requirePermission('documents:write'),
    upload.single('file'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const projectId = Number(req.params.id);
        const project = await ensureProjectInCompany(user.companyId, projectId);
        if (!project) return res.status(404).json({ error: 'Project not found' });

        const title = String(req.body.title || req.file?.originalname || 'Untitled Document').trim();
        const category = String(req.body.category || 'BOQ');
        const runAiExtraction = req.body.runAiExtraction !== 'false';
        const pastedNotes = typeof req.body.textContent === 'string' ? req.body.textContent : '';

        let fileName = req.file?.originalname || `${title.replace(/\s+/g, '_')}.txt`;
        let mimeType = req.file?.mimetype || 'text/plain';
        let fileSizeBytes = req.file?.size || Buffer.byteLength(pastedNotes, 'utf8');
        let storagePath: string | null = null;
        let fileBase64: string | undefined;
        let textContent = pastedNotes;

        if (req.file) {
          const saved = await storageAdapter.saveFile(req.file.originalname, req.file.buffer);
          storagePath = saved.storagePath;
          if (mimeType.startsWith('image/') || mimeType === 'application/pdf') {
            fileBase64 = req.file.buffer.toString('base64');
          } else {
            textContent = `${textContent}\n${req.file.buffer.toString('utf8')}`.trim();
          }
        }

        // Check existing versions of same title in this project
        const prev = await db
          .select()
          .from(projectDocuments)
          .where(and(eq(projectDocuments.projectId, projectId), eq(projectDocuments.title, title)));
        const nextVersion = prev.length + 1;

        let extractionStatus = 'PENDING';
        let extractedData: Record<string, unknown> | null = null;

        if (runAiExtraction && (fileBase64 || textContent.length > 10)) {
          try {
            extractedData = await analyzeConstructionDocument({
              title,
              category,
              mimeType,
              fileBase64,
              textContent,
            });
            extractionStatus = 'ANALYZED';
          } catch (aiErr) {
            console.error('Gemini document extraction error:', aiErr);
            extractionStatus = 'FAILED';
            extractedData = {
              error: aiErr instanceof Error ? aiErr.message : 'AI extraction failed',
            };
          }
        }

        const [doc] = await db
          .insert(projectDocuments)
          .values({
            companyId: user.companyId,
            projectId,
            title,
            category,
            fileName,
            mimeType,
            fileSizeBytes,
            storagePath,
            version: nextVersion,
            extractionStatus,
            verificationStatus: 'UNVERIFIED', // Always requires explicit human verification!
            extractedData,
            uploadedBy: user.email,
          })
          .returning();

        await logAudit(user, 'UPLOAD_DOCUMENT', 'project_document', doc.id, {
          projectId,
          title,
          category,
          version: nextVersion,
          extractionStatus,
        });
        res.status(201).json(doc);
      } catch (error) {
        console.error('POST /api/projects/:id/documents failed:', error);
        res.status(500).json({ error: 'Failed to upload document' });
      }
    }
  );

  router.patch(
    '/documents/:id/verify',
    requirePermission('documents:verify'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const id = Number(req.params.id);
        const schema = z.object({
          status: z.enum(['VERIFIED', 'REJECTED']),
          importBoqItems: z.boolean().optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid verification status' });

        const [doc] = await db
          .select()
          .from(projectDocuments)
          .where(and(eq(projectDocuments.id, id), eq(projectDocuments.companyId, user.companyId)))
          .limit(1);
        if (!doc) return res.status(404).json({ error: 'Document not found' });

        const [updated] = await db
          .update(projectDocuments)
          .set({
            verificationStatus: parsed.data.status,
            verifiedBy: user.email,
            verifiedAt: new Date(),
          })
          .where(eq(projectDocuments.id, id))
          .returning();

        // If verified and user opted to import extracted BOQ items into project BOQ
        let importedCount = 0;
        if (
          parsed.data.status === 'VERIFIED' &&
          parsed.data.importBoqItems &&
          doc.extractedData &&
          Array.isArray((doc.extractedData as { boqItems?: unknown[] }).boqItems)
        ) {
          const items = (
            doc.extractedData as {
              boqItems: Array<{
                itemCode?: string;
                category?: string;
                description?: string;
                quantity?: number;
                unit?: string;
                estimatedRate?: number;
              }>;
            }
          ).boqItems;

          for (let idx = 0; idx < items.length; idx++) {
            const it = items[idx];
            if (!it.description || !it.quantity) continue;
            const rate = Number(it.estimatedRate || 0);
            const qty = Number(it.quantity);
            await db.insert(boqItems).values({
              companyId: user.companyId,
              projectId: doc.projectId,
              revisionNumber: doc.version,
              itemCode: it.itemCode || `BOQ-AI-${Date.now().toString().slice(-4)}-${idx + 1}`,
              category: it.category || 'Extracted BOQ',
              description: it.description,
              unit: it.unit || 'Units',
              quantity: qty,
              rate,
              amount: qty * rate,
              approvalStatus: 'APPROVED',
              approvedBy: user.email,
            });
            importedCount++;
          }
        }

        await logAudit(user, 'VERIFY_DOCUMENT', 'project_document', id, {
          status: parsed.data.status,
          importedBoqItems: importedCount,
        });
        res.json({ document: updated, importedCount });
      } catch (error) {
        console.error('PATCH /api/documents/:id/verify failed:', error);
        res.status(500).json({ error: 'Failed to verify document' });
      }
    }
  );

  // 5. Work Orders
  router.post(
    '/projects/:id/work-orders',
    requirePermission('wo:write'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const projectId = Number(req.params.id);
        const project = await ensureProjectInCompany(user.companyId, projectId);
        if (!project) return res.status(404).json({ error: 'Project not found' });

        const woSchema = z.object({
          woNumber: z.string().min(2),
          clientName: z.string().min(2),
          scopeOfWork: z.string().min(4),
          contractValue: z.coerce.number().min(0),
          completedValue: z.coerce.number().min(0).default(0),
          startDate: z.string().min(8),
          completionDeadline: z.string().min(8),
          deliverables: z.string().optional(),
          materialSpecs: z.string().optional(),
          paymentConditions: z.string().optional(),
          delayPenalties: z.string().optional(),
          revisionNumber: z.coerce.number().int().min(1).default(1),
        });
        const parsed = woSchema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid work order fields' });

        const [created] = await db
          .insert(workOrders)
          .values({
            companyId: user.companyId,
            projectId,
            ...parsed.data,
            milestones: [
              { name: 'Mobilization & Substructure', targetDate: parsed.data.startDate, pctWeight: 30, completed: false },
              { name: 'Final Handover', targetDate: parsed.data.completionDeadline, pctWeight: 70, completed: false },
            ],
            status: 'ACTIVE',
          })
          .returning();

        await logAudit(user, 'CREATE_WORK_ORDER', 'work_order', created.id, { woNumber: created.woNumber });
        res.status(201).json(created);
      } catch (error) {
        console.error('POST /api/projects/:id/work-orders failed:', error);
        res.status(500).json({ error: 'Failed to create work order' });
      }
    }
  );

  // 6. BOQ Management (Single + CSV Bulk Import + Approval)
  router.post(
    '/projects/:id/boq',
    requirePermission('boq:write'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const projectId = Number(req.params.id);
        const project = await ensureProjectInCompany(user.companyId, projectId);
        if (!project) return res.status(404).json({ error: 'Project not found' });

        const itemSchema = z.object({
          itemCode: z.string().min(2),
          category: z.string().min(2),
          description: z.string().min(3),
          materialId: z.coerce.number().nullable().optional(),
          unit: z.string().min(1),
          quantity: z.coerce.number().positive(),
          rate: z.coerce.number().min(0),
          linkedPhase: z.string().optional(),
          revisionNumber: z.coerce.number().int().min(1).default(1),
        });
        const parsed = itemSchema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid BOQ item data' });

        const amount = parsed.data.quantity * parsed.data.rate;
        const [created] = await db
          .insert(boqItems)
          .values({
            companyId: user.companyId,
            projectId,
            ...parsed.data,
            materialId: parsed.data.materialId ?? null,
            amount,
            approvalStatus: 'DRAFT',
          })
          .returning();

        await logAudit(user, 'CREATE_BOQ_ITEM', 'boq_item', created.id, { itemCode: created.itemCode });
        res.status(201).json(created);
      } catch (error) {
        console.error('POST /api/projects/:id/boq failed:', error);
        res.status(500).json({ error: 'Failed to create BOQ item' });
      }
    }
  );

  router.patch(
    '/boq/:id/approve',
    requirePermission('documents:verify'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const id = Number(req.params.id);
        const [updated] = await db
          .update(boqItems)
          .set({ approvalStatus: 'APPROVED', approvedBy: user.email })
          .where(and(eq(boqItems.id, id), eq(boqItems.companyId, user.companyId)))
          .returning();
        if (!updated) return res.status(404).json({ error: 'BOQ item not found' });
        await logAudit(user, 'APPROVE_BOQ_ITEM', 'boq_item', id);
        res.json(updated);
      } catch (error) {
        console.error('PATCH /api/boq/:id/approve failed:', error);
        res.status(500).json({ error: 'Failed to approve BOQ item' });
      }
    }
  );

  // 7. Scheduling Engine (WBS Tasks + Dependencies + Delay Impact + Material Link)
  router.post(
    '/projects/:id/tasks',
    requirePermission('schedule:write'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const projectId = Number(req.params.id);
        const project = await ensureProjectInCompany(user.companyId, projectId);
        if (!project) return res.status(404).json({ error: 'Project not found' });

        const taskSchema = z.object({
          phaseName: z.string().min(2),
          name: z.string().min(2),
          description: z.string().optional(),
          plannedStartDate: z.string().min(8),
          plannedEndDate: z.string().min(8),
          assignedStaff: z.string().optional(),
          requiredWorkforce: z.coerce.number().int().min(1).default(6),
          requiredSkills: z.string().optional(),
          requiredEquipment: z.string().optional(),
          dependsOnTaskId: z.coerce.number().nullable().optional(),
          priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('MEDIUM'),
          isCriticalPath: z.boolean().default(false),
          isMilestone: z.boolean().default(false),
        });
        const parsed = taskSchema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid task fields' });

        const taskCode = `${project.projectCode.slice(-3)}-T${Math.floor(10 + Math.random() * 89)}`;
        const [created] = await db
          .insert(tasks)
          .values({
            companyId: user.companyId,
            projectId,
            taskCode,
            ...parsed.data,
            dependsOnTaskId: parsed.data.dependsOnTaskId ?? null,
            progressPct: 0,
            status: 'NOT_STARTED',
          })
          .returning();

        await logAudit(user, 'CREATE_TASK', 'task', created.id, { taskCode, name: created.name });
        res.status(201).json(created);
      } catch (error) {
        console.error('POST /api/projects/:id/tasks failed:', error);
        res.status(500).json({ error: 'Failed to create task' });
      }
    }
  );

  router.patch(
    '/tasks/:id',
    requirePermission('site:update'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const id = Number(req.params.id);
        const schema = z.object({
          status: z.enum(['NOT_STARTED', 'IN_PROGRESS', 'DELAYED', 'COMPLETED', 'ON_HOLD']).optional(),
          progressPct: z.coerce.number().int().min(0).max(100).optional(),
          delayReason: z.string().nullable().optional(),
          plannedEndDate: z.string().optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid task update' });

        const [updated] = await db
          .update(tasks)
          .set(parsed.data)
          .where(and(eq(tasks.id, id), eq(tasks.companyId, user.companyId)))
          .returning();
        if (!updated) return res.status(404).json({ error: 'Task not found' });

        // If task is marked DELAYED, generate critical alert for Project Manager
        if (parsed.data.status === 'DELAYED') {
          await db.insert(notifications).values({
            companyId: user.companyId,
            projectId: updated.projectId,
            alertType: 'TASK_DELAY',
            priority: updated.isCriticalPath ? 'CRITICAL' : 'WARNING',
            title: `Schedule Delay on ${updated.taskCode}: ${updated.name}`,
            message: `Reason: ${updated.delayReason || 'Delay reported by field team'}. Review downstream dependent tasks and adjust material delivery dates.`,
            sourceRef: updated.taskCode,
            acknowledged: false,
          });
        }

        const impact = await analyzeScheduleImpact(updated.projectId);
        await logAudit(user, 'UPDATE_TASK', 'task', id, parsed.data);
        res.json({ task: updated, scheduleImpact: impact });
      } catch (error) {
        console.error('PATCH /api/tasks/:id failed:', error);
        res.status(500).json({ error: 'Failed to update task' });
      }
    }
  );

  router.post(
    '/projects/:id/task-materials',
    requirePermission('schedule:write'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const projectId = Number(req.params.id);
        const schema = z.object({
          taskId: z.coerce.number().int().positive(),
          materialId: z.coerce.number().int().positive(),
          plannedQty: z.coerce.number().positive(),
          expectedConsumptionDate: z.string().min(8),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid material requirement payload' });

        const [created] = await db
          .insert(taskMaterialRequirements)
          .values({
            companyId: user.companyId,
            projectId,
            ...parsed.data,
            actualConsumedQty: 0,
          })
          .returning();

        await refreshAutomatedAlerts(user.companyId);
        res.status(201).json(created);
      } catch (error) {
        console.error('POST /api/projects/:id/task-materials failed:', error);
        res.status(500).json({ error: 'Failed to link material requirement to task' });
      }
    }
  );

  // 8. Material Master & Transaction-Safe Inventory Ledger
  router.get('/materials', async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const [mats, sups] = await Promise.all([
        db.select().from(materials).where(eq(materials.companyId, user.companyId)).orderBy(materials.category, materials.name),
        db.select().from(suppliers).where(eq(suppliers.companyId, user.companyId)),
      ]);
      const supMap = new Map(sups.map((s) => [s.id, s.companyName]));
      res.json(
        mats.map((m) => ({
          ...m,
          preferredSupplierName: m.preferredSupplierId ? supMap.get(m.preferredSupplierId) ?? null : null,
        }))
      );
    } catch (error) {
      console.error('GET /api/materials failed:', error);
      res.status(500).json({ error: 'Failed to load material master' });
    }
  });

  router.post(
    '/materials',
    requirePermission('inventory:adjust'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const schema = z.object({
          name: z.string().min(2),
          category: z.string().min(2),
          brand: z.string().optional(),
          specification: z.string().optional(),
          unit: z.string().min(1),
          sku: z.string().min(2),
          minStock: z.coerce.number().min(0).default(0),
          safetyStock: z.coerce.number().min(0).default(0),
          reorderLeadDays: z.coerce.number().int().min(1).default(4),
          standardCost: z.coerce.number().min(0).default(0),
          preferredSupplierId: z.coerce.number().nullable().optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid material details' });

        const code = `MAT-${parsed.data.category.slice(0, 3).toUpperCase()}-${Math.floor(100 + Math.random() * 899)}`;
        const [created] = await db
          .insert(materials)
          .values({
            companyId: user.companyId,
            materialCode: code,
            ...parsed.data,
            preferredSupplierId: parsed.data.preferredSupplierId ?? null,
          })
          .returning();

        await logAudit(user, 'CREATE_MATERIAL', 'material', created.id, { materialCode: code, name: created.name });
        res.status(201).json(created);
      } catch (error) {
        console.error('POST /api/materials failed:', error);
        res.status(500).json({ error: 'Failed to create material' });
      }
    }
  );

  router.get('/inventory', async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const [whs, mats, bals, txs, pos, poItemsAll, projs] = await Promise.all([
        db.select().from(warehouses).where(eq(warehouses.companyId, user.companyId)),
        db.select().from(materials).where(eq(materials.companyId, user.companyId)),
        db.select().from(stockBalances).where(eq(stockBalances.companyId, user.companyId)),
        db
          .select()
          .from(stockTransactions)
          .where(eq(stockTransactions.companyId, user.companyId))
          .orderBy(desc(stockTransactions.createdAt))
          .limit(80),
        db.select().from(purchaseOrders).where(eq(purchaseOrders.companyId, user.companyId)),
        db.select().from(purchaseOrderItems),
        db.select().from(projects).where(eq(projects.companyId, user.companyId)),
      ]);

      const whMap = new Map(whs.map((w) => [w.id, w]));
      const matMap = new Map(mats.map((m) => [m.id, m]));
      const projMap = new Map(projs.map((p) => [p.id, p]));

      const openPoIds = new Set(
        pos
          .filter((p) => ['APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'OVERDUE'].includes(p.status))
          .map((p) => p.id)
      );
      const poProjMap = new Map(pos.map((p) => [p.id, p.projectId]));

      const balances = bals.map((b) => {
        const m = matMap.get(b.materialId);
        const w = whMap.get(b.warehouseId);
        const p = b.projectId ? projMap.get(b.projectId) : null;
        const incomingQty = poItemsAll
          .filter((i) => openPoIds.has(i.purchaseOrderId) && i.materialId === b.materialId && poProjMap.get(i.purchaseOrderId) === b.projectId)
          .reduce((s, i) => s + Math.max(0, i.orderedQty - i.receivedQty), 0);

        const availableQty = Math.max(0, b.physicalQty - b.reservedQty);
        return {
          ...b,
          warehouseName: w?.name ?? '',
          warehouseCode: w?.code ?? '',
          warehouseType: w?.warehouseType ?? 'SITE_STORE',
          projectName: p?.name ?? 'Central Warehouse',
          projectCode: p?.projectCode ?? 'CENTRAL',
          materialCode: m?.materialCode ?? '',
          materialName: m?.name ?? '',
          category: m?.category ?? '',
          unit: m?.unit ?? '',
          standardCost: m?.standardCost ?? 0,
          safetyStock: m?.safetyStock ?? 0,
          minStock: m?.minStock ?? 0,
          availableQty,
          incomingQty,
          valuation: Math.round(b.physicalQty * (m?.standardCost ?? 0)),
        };
      });

      const transactions = txs.map((t) => ({
        ...t,
        warehouseName: whMap.get(t.warehouseId)?.name ?? '',
        materialName: matMap.get(t.materialId)?.name ?? '',
        materialCode: matMap.get(t.materialId)?.materialCode ?? '',
        unit: matMap.get(t.materialId)?.unit ?? '',
        projectCode: t.projectId ? projMap.get(t.projectId)?.projectCode ?? '' : 'CENTRAL',
      }));

      res.json({ warehouses: whs, materials: mats, balances, transactions });
    } catch (error) {
      console.error('GET /api/inventory failed:', error);
      res.status(500).json({ error: 'Failed to load inventory ledger' });
    }
  });

  // Transaction-safe stock operations (NEVER overwrites balance without immutable ledger row, blocks negative stock)
  router.post(
    '/inventory/transaction',
    requirePermission('inventory:transact'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const schema = z.object({
          warehouseId: z.coerce.number().int().positive(),
          targetWarehouseId: z.coerce.number().int().positive().optional(),
          materialId: z.coerce.number().int().positive(),
          txType: z.enum([
            'RECEIPT',
            'ISSUE',
            'CONSUMPTION',
            'RETURN',
            'DAMAGE',
            'WASTAGE',
            'TRANSFER',
            'ADJUSTMENT',
            'RESERVATION',
            'RELEASE_RESERVATION',
          ]),
          quantity: z.coerce.number().positive(),
          referenceCode: z.string().optional(),
          notes: z.string().optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ error: 'Invalid stock transaction payload' });
        }

        const { warehouseId, targetWarehouseId, materialId, txType, quantity, referenceCode, notes } =
          parsed.data;

        const [wh] = await db
          .select()
          .from(warehouses)
          .where(and(eq(warehouses.id, warehouseId), eq(warehouses.companyId, user.companyId)))
          .limit(1);
        const [mat] = await db
          .select()
          .from(materials)
          .where(and(eq(materials.id, materialId), eq(materials.companyId, user.companyId)))
          .limit(1);
        if (!wh || !mat) {
          return res.status(404).json({ error: 'Warehouse or material not found' });
        }

        const result = await db.transaction(async (tx) => {
          const existingRows = await tx
            .select()
            .from(stockBalances)
            .where(and(eq(stockBalances.warehouseId, warehouseId), eq(stockBalances.materialId, materialId)))
            .limit(1);

          const currentPhys = existingRows[0]?.physicalQty ?? 0;
          const currentRes = existingRows[0]?.reservedQty ?? 0;

          let nextPhys = currentPhys;
          let nextRes = currentRes;
          let signedDelta = quantity;

          if (txType === 'RECEIPT' || txType === 'RETURN') {
            nextPhys = currentPhys + quantity;
          } else if (['ISSUE', 'CONSUMPTION', 'DAMAGE', 'WASTAGE', 'TRANSFER'].includes(txType)) {
            const avail = currentPhys - currentRes;
            if (quantity > currentPhys || (txType !== 'DAMAGE' && quantity > avail && currentRes > 0 && quantity > currentPhys)) {
              throw new Error(
                `Insufficient physical stock: requested ${quantity} ${mat.unit}, available physical balance is ${currentPhys} ${mat.unit}.`
              );
            }
            nextPhys = currentPhys - quantity;
            if (nextPhys < nextRes) nextRes = nextPhys;
            signedDelta = -quantity;
          } else if (txType === 'RESERVATION') {
            if (currentPhys - currentRes < quantity) {
              throw new Error(
                `Cannot reserve ${quantity} ${mat.unit}; only ${currentPhys - currentRes} ${mat.unit} unreserved stock available.`
              );
            }
            nextRes = currentRes + quantity;
          } else if (txType === 'RELEASE_RESERVATION') {
            nextRes = Math.max(0, currentRes - quantity);
            signedDelta = -quantity;
          } else if (txType === 'ADJUSTMENT') {
            nextPhys = currentPhys + quantity;
          }

          if (existingRows.length > 0) {
            await tx
              .update(stockBalances)
              .set({ physicalQty: nextPhys, reservedQty: nextRes, updatedAt: new Date() })
              .where(eq(stockBalances.id, existingRows[0].id));
          } else {
            await tx.insert(stockBalances).values({
              companyId: user.companyId,
              warehouseId,
              projectId: wh.projectId,
              materialId,
              physicalQty: nextPhys,
              reservedQty: nextRes,
            });
          }

          const [ledgerRow] = await tx
            .insert(stockTransactions)
            .values({
              companyId: user.companyId,
              warehouseId,
              projectId: wh.projectId,
              materialId,
              txType: txType === 'TRANSFER' ? 'TRANSFER_OUT' : txType,
              quantity: signedDelta,
              balanceAfter: nextPhys,
              unitCost: mat.standardCost,
              referenceType: 'MANUAL_LEDGER',
              referenceCode: referenceCode || `TX-${Date.now().toString().slice(-6)}`,
              notes: notes || `${txType} recorded by ${user.fullName}`,
              createdBy: user.email,
            })
            .returning();

          // Handle atomic destination credit for inter-warehouse transfers
          if (txType === 'TRANSFER') {
            if (!targetWarehouseId || targetWarehouseId === warehouseId) {
              throw new Error('Select a valid destination warehouse for transfer.');
            }
            const [destWh] = await tx
              .select()
              .from(warehouses)
              .where(and(eq(warehouses.id, targetWarehouseId), eq(warehouses.companyId, user.companyId)))
              .limit(1);
            if (!destWh) throw new Error('Destination warehouse not found.');

            const destRows = await tx
              .select()
              .from(stockBalances)
              .where(
                and(
                  eq(stockBalances.warehouseId, targetWarehouseId),
                  eq(stockBalances.materialId, materialId)
                )
              )
              .limit(1);
            const destPhys = (destRows[0]?.physicalQty ?? 0) + quantity;

            if (destRows.length > 0) {
              await tx
                .update(stockBalances)
                .set({ physicalQty: destPhys, updatedAt: new Date() })
                .where(eq(stockBalances.id, destRows[0].id));
            } else {
              await tx.insert(stockBalances).values({
                companyId: user.companyId,
                warehouseId: targetWarehouseId,
                projectId: destWh.projectId,
                materialId,
                physicalQty: destPhys,
                reservedQty: 0,
              });
            }

            await tx.insert(stockTransactions).values({
              companyId: user.companyId,
              warehouseId: targetWarehouseId,
              projectId: destWh.projectId,
              materialId,
              txType: 'TRANSFER_IN',
              quantity,
              balanceAfter: destPhys,
              unitCost: mat.standardCost,
              referenceType: 'TRANSFER',
              referenceCode: ledgerRow.referenceCode,
              notes: `Transferred from ${wh.name}. ${notes || ''}`.trim(),
              createdBy: user.email,
            });
          }

          return { ledgerRow, nextPhys, nextRes };
        });

        await refreshAutomatedAlerts(user.companyId);
        await logAudit(user, `STOCK_${txType}`, 'stock_transaction', result.ledgerRow.id, {
          materialId,
          warehouseId,
          quantity,
        });
        res.status(201).json(result);
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Stock transaction failed';
        const status = msg.includes('Insufficient') || msg.includes('Cannot reserve') || msg.includes('destination') ? 400 : 500;
        res.status(status).json({ error: msg });
      }
    }
  );

  // 9. Deterministic MRP Forecast Endpoint
  router.get('/mrp/forecast', async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const projectId = req.query.projectId ? Number(req.query.projectId) : undefined;
      const forecasts = await calculateMaterialForecast(user.companyId, projectId);
      res.json(forecasts);
    } catch (error) {
      console.error('GET /api/mrp/forecast failed:', error);
      res.status(500).json({ error: 'Failed to calculate material forecast' });
    }
  });

  // 10. Procurement: Requisitions, Approvals, Purchase Orders & Partial Goods Receipts
  router.get('/procurement/overview', async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const [reqs, pos, poItemsAll, sups, mats, projs, whs] = await Promise.all([
        db.select().from(purchaseRequisitions).where(eq(purchaseRequisitions.companyId, user.companyId)).orderBy(desc(purchaseRequisitions.createdAt)),
        db.select().from(purchaseOrders).where(eq(purchaseOrders.companyId, user.companyId)).orderBy(desc(purchaseOrders.createdAt)),
        db.select().from(purchaseOrderItems),
        db.select().from(suppliers).where(eq(suppliers.companyId, user.companyId)),
        db.select().from(materials).where(eq(materials.companyId, user.companyId)),
        db.select().from(projects).where(eq(projects.companyId, user.companyId)),
        db.select().from(warehouses).where(eq(warehouses.companyId, user.companyId)),
      ]);

      const supMap = new Map(sups.map((s) => [s.id, s]));
      const matMap = new Map(mats.map((m) => [m.id, m]));
      const projMap = new Map(projs.map((p) => [p.id, p]));

      res.json({
        requisitions: reqs.map((r) => ({
          ...r,
          projectName: projMap.get(r.projectId)?.name ?? '',
          projectCode: projMap.get(r.projectId)?.projectCode ?? '',
          materialName: matMap.get(r.materialId)?.name ?? '',
          materialCode: matMap.get(r.materialId)?.materialCode ?? '',
          supplierName: r.supplierId ? supMap.get(r.supplierId)?.companyName ?? null : null,
        })),
        purchaseOrders: pos.map((po) => ({
          ...po,
          projectName: projMap.get(po.projectId)?.name ?? '',
          projectCode: projMap.get(po.projectId)?.projectCode ?? '',
          supplierName: supMap.get(po.supplierId)?.companyName ?? '',
          items: poItemsAll
            .filter((i) => i.purchaseOrderId === po.id)
            .map((i) => ({
              ...i,
              materialName: matMap.get(i.materialId)?.name ?? '',
              materialCode: matMap.get(i.materialId)?.materialCode ?? '',
              pendingQty: Math.max(0, i.orderedQty - i.receivedQty),
            })),
        })),
        suppliers: sups,
        materials: mats,
        projects: projs,
        warehouses: whs,
      });
    } catch (error) {
      console.error('GET /api/procurement/overview failed:', error);
      res.status(500).json({ error: 'Failed to load procurement module' });
    }
  });

  router.post(
    '/procurement/requisitions',
    requirePermission('procurement:request'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const schema = z.object({
          projectId: z.coerce.number().int().positive(),
          materialId: z.coerce.number().int().positive(),
          supplierId: z.coerce.number().int().nullable().optional(),
          recommendedQty: z.coerce.number().positive(),
          recommendedOrderDate: z.string().min(8),
          requiredArrivalDate: z.string().min(8),
          reason: z.string().min(3),
          source: z.enum(['MRP_ENGINE', 'AI_SUPERVISOR', 'SITE_REQUEST', 'MANUAL']).default('MANUAL'),
          calculationBreakdown: z.record(z.string(), z.unknown()).nullable().optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Some details of this purchase request are missing or wrong.' });

        const [mat] = await db
          .select()
          .from(materials)
          .where(and(eq(materials.id, parsed.data.materialId), eq(materials.companyId, user.companyId)))
          .limit(1);
        if (!mat) return res.status(404).json({ error: 'Material not found' });

        // Never raise a second request for a shortage that is already waiting for approval
        const [alreadyWaiting] = await db
          .select()
          .from(purchaseRequisitions)
          .where(
            and(
              eq(purchaseRequisitions.companyId, user.companyId),
              eq(purchaseRequisitions.projectId, parsed.data.projectId),
              eq(purchaseRequisitions.materialId, mat.id),
              eq(purchaseRequisitions.status, 'PENDING_APPROVAL')
            )
          )
          .limit(1);
        if (alreadyWaiting) {
          return res.status(409).json({
            error: `A request for ${mat.name} (${alreadyWaiting.prNumber}) is already waiting for approval. Approve or reject it first.`,
          });
        }

        const prNumber = `PR-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 899))}`;
        const [created] = await db
          .insert(purchaseRequisitions)
          .values({
            companyId: user.companyId,
            projectId: parsed.data.projectId,
            prNumber,
            materialId: mat.id,
            supplierId: parsed.data.supplierId ?? mat.preferredSupplierId,
            recommendedQty: parsed.data.recommendedQty,
            unit: mat.unit,
            estimatedUnitCost: mat.standardCost,
            recommendedOrderDate: parsed.data.recommendedOrderDate,
            requiredArrivalDate: parsed.data.requiredArrivalDate,
            reason: parsed.data.reason,
            calculationBreakdown: parsed.data.calculationBreakdown ?? null,
            source: parsed.data.source,
            status: 'PENDING_APPROVAL',
            requestedBy: user.fullName,
          })
          .returning();

        await logAudit(user, 'CREATE_REQUISITION', 'purchase_requisition', created.id, { prNumber });
        res.status(201).json(created);
      } catch (error) {
        console.error('POST /api/procurement/requisitions failed:', error);
        res.status(500).json({ error: 'The purchase request could not be created.' });
      }
    }
  );

  // Manager approves requisition (optionally modifies qty) -> atomically generates Purchase Order
  router.patch(
    '/procurement/requisitions/:id/decision',
    requirePermission('procurement:approve'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const id = Number(req.params.id);
        const schema = z.object({
          decision: z.enum(['APPROVE_AND_CREATE_PO', 'REJECT']),
          approvedQty: z.coerce.number().positive().optional(),
          supplierId: z.coerce.number().int().positive().optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid decision payload' });

        const [pr] = await db
          .select()
          .from(purchaseRequisitions)
          .where(and(eq(purchaseRequisitions.id, id), eq(purchaseRequisitions.companyId, user.companyId)))
          .limit(1);
        if (!pr) return res.status(404).json({ error: 'Purchase requisition not found' });

        if (parsed.data.decision === 'REJECT') {
          const [rejected] = await db
            .update(purchaseRequisitions)
            .set({ status: 'REJECTED', approvedBy: user.email })
            .where(eq(purchaseRequisitions.id, id))
            .returning();
          await logAudit(user, 'REJECT_REQUISITION', 'purchase_requisition', id);
          return res.json({ requisition: rejected });
        }

        const qty = parsed.data.approvedQty ?? pr.recommendedQty;
        let supplierId = parsed.data.supplierId ?? pr.supplierId;
        if (!supplierId) {
          const [anySup] = await db
            .select()
            .from(suppliers)
            .where(eq(suppliers.companyId, user.companyId))
            .limit(1);
          supplierId = anySup?.id ?? null;
        }
        if (!supplierId) {
          return res.status(400).json({ error: 'Please assign a supplier before converting to a Purchase Order.' });
        }

        const subtotal = qty * pr.estimatedUnitCost;
        const taxAmount = Number((subtotal * 0.18).toFixed(2));
        const totalAmount = Number((subtotal + taxAmount).toFixed(2));
        const poNumber = `PO-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 899))}`;

        const createdPo = await db.transaction(async (tx) => {
          await tx
            .update(purchaseRequisitions)
            .set({
              recommendedQty: qty,
              supplierId,
              status: 'CONVERTED_TO_PO',
              approvedBy: user.email,
            })
            .where(eq(purchaseRequisitions.id, id));

          const [po] = await tx
            .insert(purchaseOrders)
            .values({
              companyId: user.companyId,
              projectId: pr.projectId,
              poNumber,
              supplierId,
              requisitionId: pr.id,
              orderDate: new Date().toISOString().slice(0, 10),
              expectedDeliveryDate: pr.requiredArrivalDate,
              subtotal,
              taxAmount,
              totalAmount,
              status: 'SENT',
              createdBy: user.email,
              approvedBy: user.email,
            })
            .returning();

          await tx.insert(purchaseOrderItems).values({
            purchaseOrderId: po.id,
            materialId: pr.materialId,
            orderedQty: qty,
            receivedQty: 0,
            unit: pr.unit,
            unitPrice: pr.estimatedUnitCost,
            taxPct: 18,
            lineTotal: totalAmount,
          });

          return po;
        });

        await logAudit(user, 'APPROVE_REQUISITION_TO_PO', 'purchase_order', createdPo.id, {
          prNumber: pr.prNumber,
          poNumber,
          totalAmount,
        });
        res.json({ purchaseOrder: createdPo });
      } catch (error) {
        console.error('PATCH /api/procurement/requisitions/:id/decision failed:', error);
        res.status(500).json({ error: 'Failed to process requisition decision' });
      }
    }
  );

  // Direct Purchase Order Creation
  router.post(
    '/procurement/purchase-orders',
    requirePermission('procurement:approve'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const schema = z.object({
          projectId: z.coerce.number().int().positive(),
          supplierId: z.coerce.number().int().positive(),
          materialId: z.coerce.number().int().positive(),
          orderedQty: z.coerce.number().positive(),
          unitPrice: z.coerce.number().min(0),
          taxPct: z.coerce.number().min(0).default(18),
          expectedDeliveryDate: z.string().min(8),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid purchase order payload' });

        const [mat] = await db
          .select()
          .from(materials)
          .where(and(eq(materials.id, parsed.data.materialId), eq(materials.companyId, user.companyId)))
          .limit(1);
        if (!mat) return res.status(404).json({ error: 'Material not found' });

        const subtotal = parsed.data.orderedQty * parsed.data.unitPrice;
        const taxAmount = Number(((subtotal * parsed.data.taxPct) / 100).toFixed(2));
        const totalAmount = Number((subtotal + taxAmount).toFixed(2));
        const poNumber = `PO-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 899))}`;

        const po = await db.transaction(async (tx) => {
          const [createdPo] = await tx
            .insert(purchaseOrders)
            .values({
              companyId: user.companyId,
              projectId: parsed.data.projectId,
              poNumber,
              supplierId: parsed.data.supplierId,
              orderDate: new Date().toISOString().slice(0, 10),
              expectedDeliveryDate: parsed.data.expectedDeliveryDate,
              subtotal,
              taxAmount,
              totalAmount,
              status: 'SENT',
              createdBy: user.email,
              approvedBy: user.email,
            })
            .returning();

          await tx.insert(purchaseOrderItems).values({
            purchaseOrderId: createdPo.id,
            materialId: mat.id,
            orderedQty: parsed.data.orderedQty,
            receivedQty: 0,
            unit: mat.unit,
            unitPrice: parsed.data.unitPrice,
            taxPct: parsed.data.taxPct,
            lineTotal: totalAmount,
          });

          return createdPo;
        });

        await logAudit(user, 'CREATE_PURCHASE_ORDER', 'purchase_order', po.id, { poNumber, totalAmount });
        res.status(201).json(po);
      } catch (error) {
        console.error('POST /api/procurement/purchase-orders failed:', error);
        res.status(500).json({ error: 'Failed to create purchase order' });
      }
    }
  );

  // Transaction-safe Goods Receipt (Supports Partial Deliveries & Damaged Qty + Auto Stock Ledger Credit!)
  router.post(
    '/procurement/purchase-orders/:id/receive',
    requirePermission('procurement:receive'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const poId = Number(req.params.id);
        const schema = z.object({
          purchaseOrderItemId: z.coerce.number().int().positive(),
          warehouseId: z.coerce.number().int().positive(),
          receivedQty: z.coerce.number().positive(),
          damagedQty: z.coerce.number().min(0).default(0),
          invoiceNumber: z.string().optional(),
          notes: z.string().optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid goods receipt payload' });

        const [po] = await db
          .select()
          .from(purchaseOrders)
          .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.companyId, user.companyId)))
          .limit(1);
        if (!po) return res.status(404).json({ error: 'Purchase order not found' });

        const outcome = await db.transaction(async (tx) => {
          const [item] = await tx
            .select()
            .from(purchaseOrderItems)
            .where(
              and(
                eq(purchaseOrderItems.id, parsed.data.purchaseOrderItemId),
                eq(purchaseOrderItems.purchaseOrderId, poId)
              )
            )
            .limit(1);
          if (!item) throw new Error('PO line item not found');

          const pending = item.orderedQty - item.receivedQty;
          if (parsed.data.receivedQty > pending + 0.001) {
            throw new Error(`Received quantity (${parsed.data.receivedQty}) exceeds pending quantity (${pending}).`);
          }

          const newReceived = item.receivedQty + parsed.data.receivedQty;
          await tx
            .update(purchaseOrderItems)
            .set({ receivedQty: newReceived })
            .where(eq(purchaseOrderItems.id, item.id));

          await tx.insert(goodsReceipts).values({
            companyId: user.companyId,
            purchaseOrderId: poId,
            purchaseOrderItemId: item.id,
            warehouseId: parsed.data.warehouseId,
            receivedQty: parsed.data.receivedQty,
            damagedQty: parsed.data.damagedQty,
            invoiceNumber: parsed.data.invoiceNumber || null,
            notes: parsed.data.notes || null,
            receivedBy: user.email,
          });

          // Credit usable quantity (received - damaged) to warehouse stock balance + immutable ledger
          const usableQty = Math.max(0, parsed.data.receivedQty - parsed.data.damagedQty);
          const [wh] = await tx
            .select()
            .from(warehouses)
            .where(eq(warehouses.id, parsed.data.warehouseId))
            .limit(1);

          const existingBal = await tx
            .select()
            .from(stockBalances)
            .where(
              and(
                eq(stockBalances.warehouseId, parsed.data.warehouseId),
                eq(stockBalances.materialId, item.materialId)
              )
            )
            .limit(1);

          const nextPhys = (existingBal[0]?.physicalQty ?? 0) + usableQty;
          if (existingBal.length > 0) {
            await tx
              .update(stockBalances)
              .set({ physicalQty: nextPhys, updatedAt: new Date() })
              .where(eq(stockBalances.id, existingBal[0].id));
          } else {
            await tx.insert(stockBalances).values({
              companyId: user.companyId,
              warehouseId: parsed.data.warehouseId,
              projectId: wh?.projectId ?? po.projectId,
              materialId: item.materialId,
              physicalQty: nextPhys,
              reservedQty: 0,
            });
          }

          await tx.insert(stockTransactions).values({
            companyId: user.companyId,
            warehouseId: parsed.data.warehouseId,
            projectId: wh?.projectId ?? po.projectId,
            materialId: item.materialId,
            txType: 'RECEIPT',
            quantity: usableQty,
            balanceAfter: nextPhys,
            unitCost: item.unitPrice,
            referenceType: 'PURCHASE_ORDER',
            referenceCode: po.poNumber,
            notes: `GRN received ${parsed.data.receivedQty} ${item.unit}${parsed.data.damagedQty > 0 ? ` (${parsed.data.damagedQty} damaged)` : ''}. ${parsed.data.notes || ''}`.trim(),
            createdBy: user.email,
          });

          // Check all items on this PO to set RECEIVED vs PARTIALLY_RECEIVED
          const allItems = await tx
            .select()
            .from(purchaseOrderItems)
            .where(eq(purchaseOrderItems.purchaseOrderId, poId));
          const fullyReceived = allItems.every((i) => i.receivedQty >= i.orderedQty - 0.001);
          const nextStatus = fullyReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED';

          await tx
            .update(purchaseOrders)
            .set({
              status: nextStatus,
              actualDeliveryDate: fullyReceived ? new Date().toISOString().slice(0, 10) : po.actualDeliveryDate,
              invoiceRef: parsed.data.invoiceNumber || po.invoiceRef,
            })
            .where(eq(purchaseOrders.id, poId));

          if (!fullyReceived) {
            await tx.insert(notifications).values({
              companyId: user.companyId,
              projectId: po.projectId,
              alertType: 'PARTIAL_DELIVERY',
              priority: 'WARNING',
              title: `Partial Delivery Logged on ${po.poNumber}`,
              message: `Received ${newReceived}/${item.orderedQty} ${item.unit}. ${item.orderedQty - newReceived} ${item.unit} still pending.`,
              sourceRef: po.poNumber,
              acknowledged: false,
            });
          }

          return { nextStatus, newReceived, remainingPending: Math.max(0, item.orderedQty - newReceived) };
        });

        await refreshAutomatedAlerts(user.companyId);
        await logAudit(user, 'GOODS_RECEIPT', 'purchase_order', poId, outcome);
        res.json(outcome);
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Failed to record goods receipt';
        res.status(400).json({ error: msg });
      }
    }
  );

  // 11. Suppliers CRUD
  router.get('/suppliers', async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const rows = await db
        .select()
        .from(suppliers)
        .where(eq(suppliers.companyId, user.companyId))
        .orderBy(desc(suppliers.onTimeRatePct));
      res.json(rows);
    } catch (error) {
      console.error('GET /api/suppliers failed:', error);
      res.status(500).json({ error: 'Failed to load suppliers' });
    }
  });

  router.post(
    '/suppliers',
    requirePermission('suppliers:write'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const schema = z.object({
          companyName: z.string().min(2),
          contactPerson: z.string().min(2),
          phone: z.string().min(6),
          email: z.string().email(),
          address: z.string().optional(),
          gstin: z.string().optional(),
          suppliedCategories: z.string().min(2),
          paymentTerms: z.string().default('Net 30'),
          avgLeadTimeDays: z.coerce.number().int().min(1).default(4),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid supplier payload' });

        const supplierCode = `SUP-${String(Math.floor(100 + Math.random() * 899))}`;
        const [created] = await db
          .insert(suppliers)
          .values({
            companyId: user.companyId,
            supplierCode,
            ...parsed.data,
            onTimeRatePct: 90,
            rating: 4.2,
          })
          .returning();

        await logAudit(user, 'CREATE_SUPPLIER', 'supplier', created.id, { supplierCode });
        res.status(201).json(created);
      } catch (error) {
        console.error('POST /api/suppliers failed:', error);
        res.status(500).json({ error: 'Failed to create supplier' });
      }
    }
  );

  // 12. Site Operations: Daily Progress (Offline Sync Supported), Workforce & Expenses
  router.post(
    '/projects/:id/progress',
    requirePermission('site:update'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const projectId = Number(req.params.id);
        const schema = z.object({
          taskId: z.coerce.number().int().nullable().optional(),
          progressPct: z.coerce.number().int().min(0).max(100),
          workDoneSummary: z.string().min(3),
          issuesReported: z.string().optional(),
          delayHours: z.coerce.number().min(0).default(0),
          photoCaption: z.string().optional(),
          photoDataUrl: z.string().optional(),
          syncedFromOffline: z.boolean().default(false),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid site progress entry' });

        const [created] = await db
          .insert(progressUpdates)
          .values({
            companyId: user.companyId,
            projectId,
            taskId: parsed.data.taskId ?? null,
            supervisorName: user.fullName,
            progressPct: parsed.data.progressPct,
            workDoneSummary: parsed.data.workDoneSummary,
            issuesReported: parsed.data.issuesReported || null,
            delayHours: parsed.data.delayHours,
            photoCaption: parsed.data.photoCaption || null,
            photoDataUrl:
              parsed.data.photoDataUrl && parsed.data.photoDataUrl.startsWith('data:image/')
                ? parsed.data.photoDataUrl.slice(0, 450000)
                : null,
            syncedFromOffline: parsed.data.syncedFromOffline,
            createdBy: user.email,
          })
          .returning();

        if (parsed.data.taskId) {
          const nextStatus =
            parsed.data.progressPct >= 100
              ? 'COMPLETED'
              : parsed.data.delayHours > 0
                ? 'DELAYED'
                : 'IN_PROGRESS';
          await db
            .update(tasks)
            .set({
              progressPct: parsed.data.progressPct,
              status: nextStatus,
              delayReason: parsed.data.delayHours > 0 ? parsed.data.issuesReported || 'Site delay logged' : undefined,
            })
            .where(and(eq(tasks.id, parsed.data.taskId), eq(tasks.companyId, user.companyId)));
        }

        await logAudit(user, 'LOG_SITE_PROGRESS', 'progress_update', created.id, {
          projectId,
          progressPct: parsed.data.progressPct,
        });
        res.status(201).json(created);
      } catch (error) {
        console.error('POST /api/projects/:id/progress failed:', error);
        res.status(500).json({ error: 'Failed to log site progress' });
      }
    }
  );

  router.post(
    '/projects/:id/workforce',
    requirePermission('site:update'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const projectId = Number(req.params.id);
        const schema = z.object({
          teamName: z.string().min(2),
          skillCategory: z.string().min(2),
          contractorName: z.string().min(2),
          supervisorName: z.string().min(2),
          assignedTaskId: z.coerce.number().int().nullable().optional(),
          requiredWorkers: z.coerce.number().int().min(1),
          availableWorkers: z.coerce.number().int().min(0),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid workforce allocation' });

        const allocationStatus =
          parsed.data.availableWorkers < parsed.data.requiredWorkers ? 'UNDERSTAFFED' : 'ALLOCATED';
        const [created] = await db
          .insert(workers)
          .values({
            companyId: user.companyId,
            projectId,
            ...parsed.data,
            assignedTaskId: parsed.data.assignedTaskId ?? null,
            allocationStatus,
          })
          .returning();

        res.status(201).json(created);
      } catch (error) {
        console.error('POST /api/projects/:id/workforce failed:', error);
        res.status(500).json({ error: 'Failed to add workforce allocation' });
      }
    }
  );

  router.post(
    '/projects/:id/expenses',
    requirePermission('finance:write'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const projectId = Number(req.params.id);
        const schema = z.object({
          category: z.string().min(2),
          description: z.string().min(3),
          vendorName: z.string().optional(),
          amount: z.coerce.number().positive(),
          expenseDate: z.string().min(8),
          invoiceRef: z.string().optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid expense payload' });

        const proj = await ensureProjectInCompany(user.companyId, projectId);
        if (!proj) return res.status(404).json({ error: 'Project not found' });

        const [created] = await db
          .insert(expenses)
          .values({
            companyId: user.companyId,
            projectId,
            ...parsed.data,
            status: 'APPROVED',
            createdBy: user.email,
          })
          .returning();

        const nextSpend = proj.actualSpend + parsed.data.amount;
        await db.update(projects).set({ actualSpend: nextSpend }).where(eq(projects.id, projectId));

        if (proj.budget > 0 && nextSpend > proj.budget) {
          await db.insert(notifications).values({
            companyId: user.companyId,
            projectId,
            alertType: 'BUDGET_EXCEEDED',
            priority: 'CRITICAL',
            title: `Budget Exceeded on ${proj.projectCode}`,
            message: `Actual spend (${Math.round(nextSpend).toLocaleString()}) has exceeded project budget (${Math.round(proj.budget).toLocaleString()}).`,
            sourceRef: proj.projectCode,
            acknowledged: false,
          });
        }

        await logAudit(user, 'RECORD_EXPENSE', 'expense', created.id, { amount: parsed.data.amount });
        res.status(201).json(created);
      } catch (error) {
        console.error('POST /api/projects/:id/expenses failed:', error);
        res.status(500).json({ error: 'Failed to record expense' });
      }
    }
  );

  // 13. Notifications & Automated Alert Engine
  router.get('/notifications', async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const rows = await db
        .select()
        .from(notifications)
        .where(eq(notifications.companyId, user.companyId))
        .orderBy(desc(notifications.createdAt))
        .limit(60);
      res.json(rows);
    } catch (error) {
      console.error('GET /api/notifications failed:', error);
      res.status(500).json({ error: 'Failed to load alerts' });
    }
  });

  router.post('/notifications/scan', async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const newCount = await refreshAutomatedAlerts(user.companyId);
      res.json({ generatedAlerts: newCount });
    } catch (error) {
      console.error('POST /api/notifications/scan failed:', error);
      res.status(500).json({ error: 'Failed to run alert scan' });
    }
  });

  router.patch('/notifications/:id/acknowledge', async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const id = Number(req.params.id);
      const [updated] = await db
        .update(notifications)
        .set({ acknowledged: true, acknowledgedBy: user.email, acknowledgedAt: new Date() })
        .where(and(eq(notifications.id, id), eq(notifications.companyId, user.companyId)))
        .returning();
      if (!updated) return res.status(404).json({ error: 'Alert not found' });
      res.json(updated);
    } catch (error) {
      console.error('PATCH /api/notifications/:id/acknowledge failed:', error);
      res.status(500).json({ error: 'Failed to acknowledge alert' });
    }
  });

  // 14. RBAC User & Access Management
  router.get('/users', requirePermission('users:manage'), async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const [userRows, assignments] = await Promise.all([
        db.select().from(users).where(eq(users.companyId, user.companyId)).orderBy(users.id),
        db.select().from(userProjectAssignments),
      ]);
      res.json(
        userRows.map((u) => ({
          ...u,
          assignedProjectIds: assignments.filter((a) => a.userId === u.id).map((a) => a.projectId),
        }))
      );
    } catch (error) {
      console.error('GET /api/users failed:', error);
      res.status(500).json({ error: 'Failed to load team directory' });
    }
  });

  router.patch(
    '/users/:id/role',
    requirePermission('users:manage'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const id = Number(req.params.id);
        const schema = z.object({
          role: z.enum([
            'SUPER_ADMIN',
            'COMPANY_ADMIN',
            'PROJECT_MANAGER',
            'SITE_SUPERVISOR',
            'STOREKEEPER',
            'PROCUREMENT_MANAGER',
            'ENGINEER',
          ]),
          isActive: z.boolean().optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Invalid role update' });

        const [updated] = await db
          .update(users)
          .set({ role: parsed.data.role, isActive: parsed.data.isActive ?? true })
          .where(and(eq(users.id, id), eq(users.companyId, user.companyId)))
          .returning();
        if (!updated) return res.status(404).json({ error: 'User not found' });

        await logAudit(user, 'UPDATE_USER_ROLE', 'user', id, parsed.data);
        res.json(updated);
      } catch (error) {
        console.error('PATCH /api/users/:id/role failed:', error);
        res.status(500).json({ error: 'Failed to update user role' });
      }
    }
  );

  // 15. Reporting & Analytics Summary (for Export to CSV/Excel & Print-to-PDF)
  router.get('/reports/summary', requirePermission('reports:export'), async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const [projs, wos, mats, bals, pos, sups, exps, forecasts] = await Promise.all([
        db.select().from(projects).where(eq(projects.companyId, user.companyId)),
        db.select().from(workOrders).where(eq(workOrders.companyId, user.companyId)),
        db.select().from(materials).where(eq(materials.companyId, user.companyId)),
        db.select().from(stockBalances).where(eq(stockBalances.companyId, user.companyId)),
        db.select().from(purchaseOrders).where(eq(purchaseOrders.companyId, user.companyId)),
        db.select().from(suppliers).where(eq(suppliers.companyId, user.companyId)),
        db.select().from(expenses).where(eq(expenses.companyId, user.companyId)),
        calculateMaterialForecast(user.companyId),
      ]);
      const matMap = new Map(mats.map((m) => [m.id, m]));
      const supMap = new Map(sups.map((s) => [s.id, s]));

      res.json({
        generatedAt: new Date().toISOString(),
        companySummary: {
          totalProjects: projs.length,
          activeProjects: projs.filter((p) => p.status === 'ACTIVE').length,
          delayedProjects: projs.filter((p) => p.status === 'DELAYED').length,
          totalContractValue: wos.reduce((s, w) => s + w.contractValue, 0),
          completedContractValue: wos.reduce((s, w) => s + w.completedValue, 0),
          totalProcurementValue: pos.reduce((s, p) => s + p.totalAmount, 0),
          totalExpenses: exps.reduce((s, e) => s + e.amount, 0),
          inventoryValuation: bals.reduce(
            (s, b) => s + b.physicalQty * (matMap.get(b.materialId)?.standardCost ?? 0),
            0
          ),
        },
        projectPerformance: projs.map((p) => {
          const wo = wos.find((w) => w.projectId === p.id);
          return {
            projectCode: p.projectCode,
            name: p.name,
            status: p.status,
            budget: p.budget,
            actualSpend: p.actualSpend,
            costToComplete: Math.max(0, p.budget - p.actualSpend),
            woCompletionPct:
              wo && wo.contractValue > 0 ? Number(((wo.completedValue / wo.contractValue) * 100).toFixed(1)) : 0,
            deadline: p.plannedCompletionDate,
          };
        }),
        inventorySummary: bals.map((b) => {
          const m = matMap.get(b.materialId);
          return {
            materialCode: m?.materialCode ?? '',
            materialName: m?.name ?? '',
            category: m?.category ?? '',
            physicalQty: b.physicalQty,
            reservedQty: b.reservedQty,
            availableQty: Math.max(0, b.physicalQty - b.reservedQty),
            unit: m?.unit ?? '',
            valuation: Math.round(b.physicalQty * (m?.standardCost ?? 0)),
          };
        }),
        supplierPerformance: sups.map((s) => {
          const supPos = pos.filter((p) => p.supplierId === s.id);
          return {
            supplierCode: s.supplierCode,
            companyName: s.companyName,
            categories: s.suppliedCategories,
            avgLeadTimeDays: s.avgLeadTimeDays,
            onTimeRatePct: s.onTimeRatePct,
            rating: s.rating,
            totalOrders: supPos.length,
            totalOrderValue: supPos.reduce((sum, p) => sum + p.totalAmount, 0),
          };
        }),
        procurementForecasts: forecasts,
        purchaseOrders: pos.map((p) => ({
          poNumber: p.poNumber,
          supplier: supMap.get(p.supplierId)?.companyName ?? '',
          orderDate: p.orderDate,
          expectedDeliveryDate: p.expectedDeliveryDate,
          totalAmount: p.totalAmount,
          status: p.status,
        })),
      });
    } catch (error) {
      console.error('GET /api/reports/summary failed:', error);
      res.status(500).json({ error: 'Failed to generate operational reports' });
    }
  });

  // 16. BuildPilot AI Supervisor Conversational Assistant (Gemini Function Calling)
  router.post(
    '/ai/supervisor',
    requirePermission('ai:supervisor'),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.authUser!;
        const schema = z.object({
          message: z.string().max(2000).optional(),
          // One-tap answers read the records directly, without the language model
          quick: z.enum(['buy', 'late', 'deadline', 'stock', 'today']).optional(),
          projectId: z.coerce.number().int().positive().optional(),
          history: z
            .array(
              z.object({
                role: z.enum(['user', 'model']),
                text: z.string(),
              })
            )
            .optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: 'Type a question first.' });

        if (parsed.data.quick) {
          const quick = await runAiQuick({ kind: parsed.data.quick, projectId: parsed.data.projectId, user });
          return res.json(quick);
        }
        if (!parsed.data.message || parsed.data.message.trim().length < 2) {
          return res.status(400).json({ error: 'Type a question first.' });
        }

        const result = await runAiSupervisorChat({
          message: parsed.data.message,
          projectId: parsed.data.projectId,
          history: parsed.data.history,
          user,
        });

        await logAudit(user, 'AI_SUPERVISOR_QUERY', 'ai_supervisor', parsed.data.projectId ?? 'company', {
          toolsUsed: result.toolsUsed.map((t) => t.name),
        });
        res.json(result);
      } catch (error) {
        console.error('POST /api/ai/supervisor failed:', error);
        const raw = error instanceof Error ? error.message : '';
        const msg = raw.includes('GEMINI_API_KEY')
          ? 'Free-text questions need the AI key to be set up on the server. The one-tap buttons still work.'
          : 'The assistant could not answer just now. Please try again.';
        res.status(500).json({ error: msg });
      }
    }
  );

  // Audit logs viewer
  router.get('/audit-logs', async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const rows = await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.companyId, user.companyId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(50);
      res.json(rows);
    } catch (error) {
      console.error('GET /api/audit-logs failed:', error);
      res.status(500).json({ error: 'Failed to load audit logs' });
    }
  });

  return router;
}
