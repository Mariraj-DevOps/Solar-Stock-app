import { eq, and, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  projects,
  materials,
  stockBalances,
  tasks,
  taskMaterialRequirements,
  purchaseOrders,
  purchaseOrderItems,
  purchaseRequisitions,
  suppliers,
  notifications,
} from '../db/schema.ts';

export interface MaterialForecastRow {
  projectId: number;
  projectCode: string;
  projectName: string;
  materialId: number;
  materialCode: string;
  materialName: string;
  category: string;
  unit: string;
  unitCost: number;
  physicalStock: number;
  reservedStock: number;
  availableStock: number;
  incomingStock: number;
  earliestIncomingDate: string | null;
  plannedRequirement: number;
  actualConsumed: number;
  remainingRequirement: number;
  nextRequiredDate: string | null;
  safetyStock: number;
  avgDailyConsumption: number;
  supplierLeadTimeDays: number;
  ropThreshold: number;
  projectedShortage: number;
  recommendedPurchaseQty: number;
  /** Quantity already asked for in purchase requests that are still waiting for approval. */
  pendingRequestQty: number;
  recommendedOrderDate: string | null;
  requiredArrivalDate: string | null;
  status: 'CRITICAL_SHORTAGE' | 'ORDER_SOON' | 'COVERED' | 'EXCESS_STOCK';
  supplierName: string | null;
  preferredSupplierId: number | null;
  reason: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  calculationBreakdown: {
    physicalStock: number;
    reservedStock: number;
    availableStock: number;
    confirmedIncomingBeforeNeed: number;
    totalIncoming: number;
    remainingTaskDemand: number;
    safetyStock: number;
    ropFormula: string;
    leadTimeDays: number;
  };
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(isoDate + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(startIso: string, endIso: string): number {
  const a = new Date(startIso + 'T00:00:00Z').getTime();
  const b = new Date(endIso + 'T00:00:00Z').getTime();
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

export async function calculateMaterialForecast(
  companyId: number,
  filterProjectId?: number
): Promise<MaterialForecastRow[]> {
  const today = new Date().toISOString().slice(0, 10);

  const projectRows = filterProjectId
    ? await db
        .select()
        .from(projects)
        .where(and(eq(projects.companyId, companyId), eq(projects.id, filterProjectId)))
    : await db.select().from(projects).where(eq(projects.companyId, companyId));

  if (projectRows.length === 0) return [];
  const projectIds = projectRows.map((p) => p.id);
  const projectMap = new Map(projectRows.map((p) => [p.id, p]));

  const [materialRows, supplierRows, balanceRows, reqRows, taskRows, poRows, pendingRequestRows] = await Promise.all([
    db.select().from(materials).where(eq(materials.companyId, companyId)),
    db.select().from(suppliers).where(eq(suppliers.companyId, companyId)),
    db.select().from(stockBalances).where(eq(stockBalances.companyId, companyId)),
    db
      .select()
      .from(taskMaterialRequirements)
      .where(
        and(
          eq(taskMaterialRequirements.companyId, companyId),
          inArray(taskMaterialRequirements.projectId, projectIds)
        )
      ),
    db
      .select()
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), inArray(tasks.projectId, projectIds))),
    db
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.companyId, companyId), inArray(purchaseOrders.projectId, projectIds))),
    db
      .select()
      .from(purchaseRequisitions)
      .where(
        and(
          eq(purchaseRequisitions.companyId, companyId),
          eq(purchaseRequisitions.status, 'PENDING_APPROVAL'),
          inArray(purchaseRequisitions.projectId, projectIds)
        )
      ),
  ]);

  // Requests waiting for approval, so the same shortage is never requested twice
  const pendingRequestQtyByKey = new Map<string, number>();
  for (const r of pendingRequestRows) {
    const key = `${r.projectId}:${r.materialId}`;
    pendingRequestQtyByKey.set(key, (pendingRequestQtyByKey.get(key) ?? 0) + r.recommendedQty);
  }

  const activePoIds = poRows
    .filter((po) => ['APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'OVERDUE'].includes(po.status))
    .map((po) => po.id);

  const poItemRows =
    activePoIds.length > 0
      ? await db
          .select()
          .from(purchaseOrderItems)
          .where(inArray(purchaseOrderItems.purchaseOrderId, activePoIds))
      : [];

  const materialMap = new Map(materialRows.map((m) => [m.id, m]));
  const supplierMap = new Map(supplierRows.map((s) => [s.id, s]));
  const taskMap = new Map(taskRows.map((t) => [t.id, t]));
  const poMap = new Map(poRows.map((po) => [po.id, po]));

  // Group requirements by (projectId, materialId)
  const grouped = new Map<
    string,
    {
      projectId: number;
      materialId: number;
      planned: number;
      consumed: number;
      dates: string[];
      activeDaysSpan: number;
    }
  >();

  for (const r of reqRows) {
    const key = `${r.projectId}:${r.materialId}`;
    const existing = grouped.get(key) ?? {
      projectId: r.projectId,
      materialId: r.materialId,
      planned: 0,
      consumed: 0,
      dates: [],
      activeDaysSpan: 14,
    };
    existing.planned += r.plannedQty;
    existing.consumed += r.actualConsumedQty;
    existing.dates.push(r.expectedConsumptionDate);
    const task = taskMap.get(r.taskId);
    if (task) {
      const span = Math.max(1, daysBetween(task.plannedStartDate, task.plannedEndDate));
      existing.activeDaysSpan = Math.max(existing.activeDaysSpan, span);
    }
    grouped.set(key, existing);
  }

  // Also include project stock items with excess stock even if no task links yet
  for (const b of balanceRows) {
    if (!b.projectId || !projectMap.has(b.projectId)) continue;
    const key = `${b.projectId}:${b.materialId}`;
    if (!grouped.has(key) && b.physicalQty > 0) {
      grouped.set(key, {
        projectId: b.projectId,
        materialId: b.materialId,
        planned: 0,
        consumed: 0,
        dates: [],
        activeDaysSpan: 30,
      });
    }
  }

  const results: MaterialForecastRow[] = [];

  for (const entry of grouped.values()) {
    const proj = projectMap.get(entry.projectId);
    const mat = materialMap.get(entry.materialId);
    if (!proj || !mat) continue;

    // Sum project-site stock balances for this project + material
    const projBalances = balanceRows.filter(
      (b) => b.projectId === proj.id && b.materialId === mat.id
    );
    const physicalStock = projBalances.reduce((sum, b) => sum + b.physicalQty, 0);
    const reservedStock = projBalances.reduce((sum, b) => sum + b.reservedQty, 0);
    const availableStock = Math.max(0, physicalStock - reservedStock);

    // Incoming confirmed pending PO quantities (NEVER counted as physical stock!)
    const matchingPoItems = poItemRows.filter((item) => {
      const po = poMap.get(item.purchaseOrderId);
      return po && po.projectId === proj.id && item.materialId === mat.id;
    });

    let incomingStock = 0;
    let earliestIncomingDate: string | null = null;
    for (const item of matchingPoItems) {
      const pending = Math.max(0, item.orderedQty - item.receivedQty);
      if (pending > 0) {
        incomingStock += pending;
        const po = poMap.get(item.purchaseOrderId);
        if (po && (!earliestIncomingDate || po.expectedDeliveryDate < earliestIncomingDate)) {
          earliestIncomingDate = po.expectedDeliveryDate;
        }
      }
    }

    const remainingRequirement = Math.max(0, entry.planned - entry.consumed);
    const sortedDates = [...entry.dates].sort();
    const nextRequiredDate = sortedDates.length > 0 ? sortedDates[0] : null;

    const supplier = mat.preferredSupplierId ? supplierMap.get(mat.preferredSupplierId) : undefined;
    const leadTimeDays = supplier?.avgLeadTimeDays ?? mat.reorderLeadDays ?? 4;
    const avgDailyConsumption =
      remainingRequirement > 0 ? Number((remainingRequirement / entry.activeDaysSpan).toFixed(2)) : 0;
    const ropThreshold = Number((avgDailyConsumption * leadTimeDays + mat.safetyStock).toFixed(2));

    // Avoid double purchasing: deduct BOTH availableStock AND confirmed incomingStock
    const effectiveSupply = availableStock + incomingStock;
    const rawDeficit = Math.max(0, remainingRequirement - effectiveSupply);
    const targetWithSafety =
      remainingRequirement > 0 ? remainingRequirement + mat.safetyStock : mat.minStock;
    const recommendedPurchaseQty =
      remainingRequirement > 0 && effectiveSupply < targetWithSafety
        ? Math.ceil(targetWithSafety - effectiveSupply)
        : 0;

    // Determine schedule-driven order date: requiredArrivalDate = 1 day before task starts,
    // recommendedOrderDate = requiredArrivalDate - supplierLeadTimeDays
    const requiredArrivalDate = nextRequiredDate ? addDays(nextRequiredDate, -1) : null;
    let recommendedOrderDate = requiredArrivalDate ? addDays(requiredArrivalDate, -leadTimeDays) : null;
    if (recommendedOrderDate && recommendedOrderDate < today) {
      recommendedOrderDate = today;
    }

    // Status classification
    let status: MaterialForecastRow['status'] = 'COVERED';
    // Plain-language explanations shown to users next to each recommendation
    const day = (iso: string | null) =>
      iso
        ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
        : 'the planned date';
    let reason = 'Stock and orders on the way are enough for the planned work.';

    if (recommendedPurchaseQty > 0) {
      const daysUntilNeed = nextRequiredDate ? daysBetween(today, nextRequiredDate) : 30;
      if (rawDeficit > 0 && daysUntilNeed <= leadTimeDays + 4) {
        status = 'CRITICAL_SHORTAGE';
        reason = `The schedule needs ${remainingRequirement} ${mat.unit} by ${day(nextRequiredDate)}. You have ${availableStock} in stock and ${incomingStock} on the way, so you are ${rawDeficit} ${mat.unit} short. The supplier takes ${leadTimeDays} days to deliver, so order now.`;
      } else {
        status = 'ORDER_SOON';
        reason = `Order ${recommendedPurchaseQty} ${mat.unit} by ${day(recommendedOrderDate)} so it arrives by ${day(requiredArrivalDate)}. The supplier takes ${leadTimeDays} days, and this keeps the minimum of ${mat.safetyStock} ${mat.unit} in stock.`;
      }
    } else if (remainingRequirement > 0 && availableStock > remainingRequirement * 2.5) {
      status = 'EXCESS_STOCK';
      reason = `You have ${availableStock} ${mat.unit} but the remaining work needs only ${remainingRequirement} ${mat.unit}. Do not buy more; consider moving some to another site.`;
    } else if (remainingRequirement === 0 && availableStock > mat.safetyStock * 2 && availableStock > 0) {
      status = 'EXCESS_STOCK';
      reason = `${availableStock} ${mat.unit} is sitting unused. No planned task needs it.`;
    }

    const confidence: MaterialForecastRow['confidence'] =
      nextRequiredDate && supplier ? 'HIGH' : nextRequiredDate ? 'MEDIUM' : 'LOW';

    results.push({
      projectId: proj.id,
      projectCode: proj.projectCode,
      projectName: proj.name,
      materialId: mat.id,
      materialCode: mat.materialCode,
      materialName: mat.name,
      category: mat.category,
      unit: mat.unit,
      unitCost: mat.standardCost,
      physicalStock,
      reservedStock,
      availableStock,
      incomingStock,
      earliestIncomingDate,
      plannedRequirement: entry.planned,
      actualConsumed: entry.consumed,
      remainingRequirement,
      nextRequiredDate,
      safetyStock: mat.safetyStock,
      avgDailyConsumption,
      supplierLeadTimeDays: leadTimeDays,
      ropThreshold,
      projectedShortage: rawDeficit,
      recommendedPurchaseQty,
      pendingRequestQty: pendingRequestQtyByKey.get(`${proj.id}:${mat.id}`) ?? 0,
      recommendedOrderDate: recommendedPurchaseQty > 0 ? recommendedOrderDate : null,
      requiredArrivalDate: recommendedPurchaseQty > 0 ? requiredArrivalDate : null,
      status,
      supplierName: supplier?.companyName ?? null,
      preferredSupplierId: supplier?.id ?? null,
      reason,
      confidence,
      calculationBreakdown: {
        physicalStock,
        reservedStock,
        availableStock,
        confirmedIncomingBeforeNeed: incomingStock,
        totalIncoming: incomingStock,
        remainingTaskDemand: remainingRequirement,
        safetyStock: mat.safetyStock,
        ropFormula: `${avgDailyConsumption}/day × ${leadTimeDays}d + ${mat.safetyStock} safety = ${ropThreshold}`,
        leadTimeDays,
      },
    });
  }

  // Sort critical shortages first, then order soon, then excess, then covered
  const priorityRank: Record<MaterialForecastRow['status'], number> = {
    CRITICAL_SHORTAGE: 0,
    ORDER_SOON: 1,
    EXCESS_STOCK: 2,
    COVERED: 3,
  };
  results.sort((a, b) => priorityRank[a.status] - priorityRank[b.status]);
  return results;
}

export async function analyzeScheduleImpact(projectId: number) {
  const projectTasks = await db.select().from(tasks).where(eq(tasks.projectId, projectId));
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) return null;

  const delayedTasks = projectTasks.filter((t) => t.status === 'DELAYED');
  const taskById = new Map(projectTasks.map((t) => [t.id, t]));

  // Trace dependent downstream tasks affected by any delayed task
  const affectedMap = new Map<number, { taskCode: string; name: string; causedBy: string; isCriticalPath: boolean }>();
  for (const dt of delayedTasks) {
    const queue = [dt.id];
    while (queue.length > 0) {
      const parentId = queue.shift()!;
      for (const candidate of projectTasks) {
        if (candidate.dependsOnTaskId === parentId && !affectedMap.has(candidate.id)) {
          affectedMap.set(candidate.id, {
            taskCode: candidate.taskCode,
            name: candidate.name,
            causedBy: dt.taskCode,
            isCriticalPath: candidate.isCriticalPath,
          });
          queue.push(candidate.id);
        }
      }
    }
  }

  // Estimate delay slip days
  let estimatedSlipDays = 0;
  for (const dt of delayedTasks) {
    const baseSlip = dt.isCriticalPath ? 7 : 3;
    estimatedSlipDays += baseSlip;
  }

  const forecastCompletionDate =
    estimatedSlipDays > 0
      ? addDays(project.plannedCompletionDate, estimatedSlipDays)
      : project.plannedCompletionDate;

  const avgProgress =
    projectTasks.length > 0
      ? Math.round(projectTasks.reduce((s, t) => s + t.progressPct, 0) / projectTasks.length)
      : 0;

  return {
    projectId: project.id,
    projectName: project.name,
    plannedCompletionDate: project.plannedCompletionDate,
    forecastCompletionDate,
    estimatedSlipDays,
    willMeetDeadline: estimatedSlipDays === 0,
    avgProgress,
    delayedTasks: delayedTasks.map((t) => ({
      id: t.id,
      taskCode: t.taskCode,
      name: t.name,
      delayReason: t.delayReason,
      isCriticalPath: t.isCriticalPath,
      progressPct: t.progressPct,
    })),
    affectedDependentTasks: Array.from(affectedMap.values()),
    criticalPathTasks: projectTasks
      .filter((t) => t.isCriticalPath)
      .map((t) => ({
        id: t.id,
        taskCode: t.taskCode,
        name: t.name,
        status: t.status,
        progressPct: t.progressPct,
        dependsOn: t.dependsOnTaskId ? taskById.get(t.dependsOnTaskId)?.taskCode ?? null : null,
      })),
  };
}

export async function refreshAutomatedAlerts(companyId: number) {
  const today = new Date().toISOString().slice(0, 10);
  const forecasts = await calculateMaterialForecast(companyId);
  const poRows = await db.select().from(purchaseOrders).where(eq(purchaseOrders.companyId, companyId));
  const existingNotifs = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.companyId, companyId), eq(notifications.acknowledged, false)));

  const existingKeys = new Set(existingNotifs.map((n) => `${n.alertType}:${n.sourceRef ?? ''}`));
  const toInsert: Array<typeof notifications.$inferInsert> = [];

  for (const f of forecasts) {
    if (f.status === 'CRITICAL_SHORTAGE') {
      const ref = `${f.projectCode}:${f.materialCode}`;
      if (!existingKeys.has(`MATERIAL_SHORTAGE:${ref}`)) {
        toInsert.push({
          companyId,
          projectId: f.projectId,
          alertType: 'MATERIAL_SHORTAGE',
          priority: 'CRITICAL',
          title: `Shortage Risk: ${f.materialName} (${f.projectCode})`,
          message: f.reason,
          sourceRef: ref,
          acknowledged: false,
        });
      }
    } else if (f.availableStock < f.safetyStock && f.remainingRequirement > 0) {
      const ref = `${f.projectCode}:${f.materialCode}`;
      if (!existingKeys.has(`LOW_STOCK:${ref}`)) {
        toInsert.push({
          companyId,
          projectId: f.projectId,
          alertType: 'LOW_STOCK',
          priority: 'WARNING',
          title: `Below Safety Stock: ${f.materialName} (${f.projectCode})`,
          message: `Available ${f.availableStock} ${f.unit} is below safety stock threshold of ${f.safetyStock} ${f.unit}.`,
          sourceRef: ref,
          acknowledged: false,
        });
      }
    }
  }

  for (const po of poRows) {
    if (
      ['APPROVED', 'SENT', 'PARTIALLY_RECEIVED'].includes(po.status) &&
      po.expectedDeliveryDate < today
    ) {
      await db
        .update(purchaseOrders)
        .set({ status: 'OVERDUE' })
        .where(eq(purchaseOrders.id, po.id));

      if (!existingKeys.has(`OVERDUE_DELIVERY:${po.poNumber}`)) {
        toInsert.push({
          companyId,
          projectId: po.projectId,
          alertType: 'OVERDUE_DELIVERY',
          priority: 'CRITICAL',
          title: `Overdue Purchase Order ${po.poNumber}`,
          message: `Expected delivery date ${po.expectedDeliveryDate} has passed. Follow up with supplier immediately.`,
          sourceRef: po.poNumber,
          acknowledged: false,
        });
      }
    }
  }

  if (toInsert.length > 0) {
    await db.insert(notifications).values(toInsert);
  }
  return toInsert.length;
}
