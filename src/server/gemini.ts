import { GoogleGenAI, FunctionDeclaration, Type } from '@google/genai';
import { eq, and, desc, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  projects,
  workOrders,
  boqItems,
  tasks,
  materials,
  stockBalances,
  stockTransactions,
  warehouses,
  purchaseOrders,
  purchaseOrderItems,
  suppliers,
  purchaseRequisitions,
} from '../db/schema.ts';
import { AppUser, getAuthorizedProjectIds } from '../middleware/auth.ts';
import { calculateMaterialForecast, analyzeScheduleImpact } from './mrp-engine.ts';
import { hasPermission } from '../lib/rbac.ts';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// 1. Structured Document Extraction (Blueprints, BOQ, Work Orders, Quotations, Invoices)
export async function analyzeConstructionDocument(params: {
  title: string;
  category: string;
  mimeType: string;
  fileBase64?: string;
  textContent?: string;
}) {
  const ai = getAiClient();

  const prompt = `You are a senior quantity surveyor and construction engineering document analyst for BuildPilot AI.
Analyze the uploaded ${params.category} document titled "${params.title}".
Extract ONLY facts explicitly visible in the document. If any field is not present, return null or an empty array—never invent quantities, prices, or dates.
Remind reviewers that extracted figures are drafts pending authorized engineering verification.`;

  const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
  if (params.fileBase64 && (params.mimeType.startsWith('image/') || params.mimeType === 'application/pdf')) {
    parts.push({
      inlineData: {
        mimeType: params.mimeType,
        data: params.fileBase64,
      },
    });
  }
  if (params.textContent) {
    parts.push({ text: `Document Text / CSV Content:\n${params.textContent.slice(0, 18000)}` });
  }
  parts.push({ text: prompt });

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts },
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING, description: 'Concise engineering summary of the document.' },
          projectDetails: { type: Type.STRING, description: 'Project name, client, or contract reference if found.' },
          buildingDimensions: { type: Type.STRING, description: 'Floor counts, areas, or blueprint dimensions if found.' },
          boqItems: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                itemCode: { type: Type.STRING },
                category: { type: Type.STRING },
                description: { type: Type.STRING },
                quantity: { type: Type.NUMBER },
                unit: { type: Type.STRING },
                estimatedRate: { type: Type.NUMBER },
              },
            },
          },
          materials: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                specification: { type: Type.STRING },
                quantity: { type: Type.NUMBER },
                unit: { type: Type.STRING },
              },
            },
          },
          scheduleMilestones: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                activity: { type: Type.STRING },
                plannedStart: { type: Type.STRING },
                plannedEnd: { type: Type.STRING },
              },
            },
          },
          supplierDetails: { type: Type.STRING, description: 'Supplier name, quotation number, or delivery lead time if found.' },
          verificationWarnings: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Any illegible values, unit ambiguities, or items needing engineer sign-off.',
          },
        },
      },
    },
  });

  const raw = (response.text ?? '{}').trim();
  return JSON.parse(raw) as Record<string, unknown>;
}

// 2. BuildPilot AI Supervisor Function Declarations (Authorized DB Tools)
const supervisorTools: FunctionDeclaration[] = [
  {
    name: 'get_project_overview',
    description: 'Get list of authorized projects with budget, spend, status, location, and completion dates.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectId: { type: Type.NUMBER, description: 'Optional project ID to filter a specific project.' },
      },
    },
  },
  {
    name: 'get_project_schedule',
    description: 'Get construction WBS tasks, dates, critical path status, progress %, and delayed tasks.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectId: { type: Type.NUMBER, description: 'Optional project ID.' },
      },
    },
  },
  {
    name: 'get_work_order_details',
    description: 'Get Work Order contract values, completed value, completion %, milestones, and deadlines.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectId: { type: Type.NUMBER, description: 'Optional project ID.' },
      },
    },
  },
  {
    name: 'get_boq_items',
    description: 'Get Bill of Quantities line items, quantities, rates, and approval statuses.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectId: { type: Type.NUMBER, description: 'Optional project ID.' },
      },
    },
  },
  {
    name: 'get_available_stock',
    description: 'Get current physical stock, reserved stock, and available stock across central warehouse and project sites.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectId: { type: Type.NUMBER, description: 'Optional project ID.' },
        materialQuery: { type: Type.STRING, description: 'Optional material keyword such as cement, steel, tiles.' },
      },
    },
  },
  {
    name: 'get_stock_transactions',
    description: 'Get recent immutable stock ledger movements including receipts, consumption, damage, and wastage.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        txType: { type: Type.STRING, description: 'Optional filter: RECEIPT, CONSUMPTION, WASTAGE, DAMAGE, ISSUE.' },
      },
    },
  },
  {
    name: 'get_pending_purchase_orders',
    description: 'Get open, partially received, and overdue purchase orders with pending quantities and delivery dates.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        onlyOverdue: { type: Type.BOOLEAN, description: 'If true, return only overdue deliveries.' },
      },
    },
  },
  {
    name: 'get_material_forecast',
    description: 'Run deterministic schedule-based Material Requirement Planning (MRP) to identify shortages, recommended order quantities, order dates, and overstocked items.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectId: { type: Type.NUMBER, description: 'Optional project ID.' },
      },
    },
  },
  {
    name: 'get_supplier_information',
    description: 'Get supplier directory with average delivery lead time, on-time delivery %, ratings, and categories.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'get_project_deadline',
    description: 'Analyze critical path delays and forecast whether a project will finish before its Work Order deadline.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectId: { type: Type.NUMBER, description: 'Project ID to analyze.' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'create_purchase_requisition',
    description: 'Create a DRAFT purchase requisition awaiting human manager approval. Never commits funds or sends a PO.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectId: { type: Type.NUMBER, description: 'Target project ID.' },
        materialId: { type: Type.NUMBER, description: 'Material ID from forecast or stock.' },
        quantity: { type: Type.NUMBER, description: 'Recommended quantity to requisition.' },
        requiredArrivalDate: { type: Type.STRING, description: 'YYYY-MM-DD required site arrival date.' },
        reason: { type: Type.STRING, description: 'Justification citing schedule task and stock position.' },
      },
      required: ['projectId', 'materialId', 'quantity', 'requiredArrivalDate', 'reason'],
    },
  },
];

async function executeSupervisorTool(
  name: string,
  args: Record<string, unknown>,
  user: AppUser
): Promise<unknown> {
  const allowedProjectIds = await getAuthorizedProjectIds(user);
  const filterProjectId = typeof args.projectId === 'number' ? args.projectId : undefined;

  if (filterProjectId && allowedProjectIds !== null && !allowedProjectIds.includes(filterProjectId)) {
    return { error: `Access denied to project ID ${filterProjectId} for your role.` };
  }

  const getScopedProjects = async () => {
    const all = await db.select().from(projects).where(eq(projects.companyId, user.companyId));
    let scoped = allowedProjectIds ? all.filter((p) => allowedProjectIds.includes(p.id)) : all;
    if (filterProjectId) scoped = scoped.filter((p) => p.id === filterProjectId);
    return scoped;
  };

  switch (name) {
    case 'get_project_overview': {
      const scoped = await getScopedProjects();
      return {
        projects: scoped.map((p) => ({
          id: p.id,
          code: p.projectCode,
          name: p.name,
          client: p.clientName,
          status: p.status,
          budget: p.budget,
          actualSpend: p.actualSpend,
          startDate: p.startDate,
          plannedCompletionDate: p.plannedCompletionDate,
          siteAddress: p.siteAddress,
          managerName: p.managerName,
        })),
      };
    }

    case 'get_project_schedule': {
      const scoped = await getScopedProjects();
      const ids = scoped.map((p) => p.id);
      if (ids.length === 0) return { tasks: [] };
      const rows = await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.companyId, user.companyId), inArray(tasks.projectId, ids)));
      const pMap = new Map(scoped.map((p) => [p.id, p.name]));
      return {
        tasks: rows.map((t) => ({
          id: t.id,
          project: pMap.get(t.projectId),
          taskCode: t.taskCode,
          phase: t.phaseName,
          name: t.name,
          plannedStart: t.plannedStartDate,
          plannedEnd: t.plannedEndDate,
          progressPct: t.progressPct,
          status: t.status,
          isCriticalPath: t.isCriticalPath,
          delayReason: t.delayReason,
          assignedStaff: t.assignedStaff,
        })),
      };
    }

    case 'get_work_order_details': {
      const scoped = await getScopedProjects();
      const ids = scoped.map((p) => p.id);
      if (ids.length === 0) return { workOrders: [] };
      const rows = await db
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.companyId, user.companyId), inArray(workOrders.projectId, ids)));
      return {
        workOrders: rows.map((w) => ({
          woNumber: w.woNumber,
          projectId: w.projectId,
          clientName: w.clientName,
          contractValue: w.contractValue,
          completedValue: w.completedValue,
          completionPct: w.contractValue > 0 ? Number(((w.completedValue / w.contractValue) * 100).toFixed(1)) : 0,
          completionDeadline: w.completionDeadline,
          status: w.status,
          delayPenalties: w.delayPenalties,
        })),
      };
    }

    case 'get_boq_items': {
      const scoped = await getScopedProjects();
      const ids = scoped.map((p) => p.id);
      if (ids.length === 0) return { boqItems: [] };
      const rows = await db
        .select()
        .from(boqItems)
        .where(and(eq(boqItems.companyId, user.companyId), inArray(boqItems.projectId, ids)));
      return { boqItems: rows };
    }

    case 'get_available_stock': {
      const [balRows, matRows, whRows, projRows] = await Promise.all([
        db.select().from(stockBalances).where(eq(stockBalances.companyId, user.companyId)),
        db.select().from(materials).where(eq(materials.companyId, user.companyId)),
        db.select().from(warehouses).where(eq(warehouses.companyId, user.companyId)),
        getScopedProjects(),
      ]);
      const matMap = new Map(matRows.map((m) => [m.id, m]));
      const whMap = new Map(whRows.map((w) => [w.id, w]));
      const allowedSet = new Set(projRows.map((p) => p.id));
      const q = typeof args.materialQuery === 'string' ? args.materialQuery.toLowerCase() : '';

      const items = balRows
        .filter((b) => (b.projectId === null ? !filterProjectId : allowedSet.has(b.projectId)))
        .map((b) => {
          const mat = matMap.get(b.materialId);
          const wh = whMap.get(b.warehouseId);
          return {
            materialId: b.materialId,
            materialCode: mat?.materialCode,
            materialName: mat?.name,
            unit: mat?.unit,
            warehouse: wh?.name,
            projectId: b.projectId,
            physicalStock: b.physicalQty,
            reservedStock: b.reservedQty,
            availableStock: Math.max(0, b.physicalQty - b.reservedQty),
            safetyStock: mat?.safetyStock ?? 0,
          };
        })
        .filter((i) => !q || (i.materialName ?? '').toLowerCase().includes(q) || (i.materialCode ?? '').toLowerCase().includes(q));

      return { stock: items };
    }

    case 'get_stock_transactions': {
      const txType = typeof args.txType === 'string' ? args.txType.toUpperCase() : undefined;
      const rows = await db
        .select()
        .from(stockTransactions)
        .where(eq(stockTransactions.companyId, user.companyId))
        .orderBy(desc(stockTransactions.createdAt))
        .limit(30);
      const matRows = await db.select().from(materials).where(eq(materials.companyId, user.companyId));
      const matMap = new Map(matRows.map((m) => [m.id, m]));

      const filtered = txType ? rows.filter((r) => r.txType === txType) : rows;
      return {
        transactions: filtered.map((r) => ({
          id: r.id,
          type: r.txType,
          material: matMap.get(r.materialId)?.name,
          unit: matMap.get(r.materialId)?.unit,
          quantity: r.quantity,
          unitCost: r.unitCost,
          estimatedValue: Math.abs(r.quantity) * r.unitCost,
          referenceCode: r.referenceCode,
          notes: r.notes,
          createdAt: r.createdAt,
        })),
      };
    }

    case 'get_pending_purchase_orders': {
      const onlyOverdue = args.onlyOverdue === true;
      const [poRows, itemRows, matRows, supRows, projRows] = await Promise.all([
        db.select().from(purchaseOrders).where(eq(purchaseOrders.companyId, user.companyId)),
        db.select().from(purchaseOrderItems),
        db.select().from(materials).where(eq(materials.companyId, user.companyId)),
        db.select().from(suppliers).where(eq(suppliers.companyId, user.companyId)),
        getScopedProjects(),
      ]);
      const matMap = new Map(matRows.map((m) => [m.id, m]));
      const supMap = new Map(supRows.map((s) => [s.id, s]));
      const projMap = new Map(projRows.map((p) => [p.id, p]));

      const openPos = poRows
        .filter((po) => projMap.has(po.projectId))
        .filter((po) =>
          onlyOverdue
            ? po.status === 'OVERDUE'
            : ['DRAFT', 'APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'OVERDUE'].includes(po.status)
        );

      return {
        purchaseOrders: openPos.map((po) => ({
          poNumber: po.poNumber,
          project: projMap.get(po.projectId)?.name,
          supplier: supMap.get(po.supplierId)?.companyName,
          status: po.status,
          orderDate: po.orderDate,
          expectedDeliveryDate: po.expectedDeliveryDate,
          totalAmount: po.totalAmount,
          items: itemRows
            .filter((i) => i.purchaseOrderId === po.id)
            .map((i) => ({
              material: matMap.get(i.materialId)?.name,
              orderedQty: i.orderedQty,
              receivedQty: i.receivedQty,
              pendingQty: Math.max(0, i.orderedQty - i.receivedQty),
              unit: i.unit,
            })),
        })),
      };
    }

    case 'get_material_forecast': {
      const forecasts = await calculateMaterialForecast(user.companyId, filterProjectId);
      const scoped = await getScopedProjects();
      const allowedSet = new Set(scoped.map((p) => p.id));
      return {
        forecasts: forecasts.filter((f) => allowedSet.has(f.projectId)),
      };
    }

    case 'get_supplier_information': {
      const rows = await db
        .select()
        .from(suppliers)
        .where(eq(suppliers.companyId, user.companyId));
      return { suppliers: rows };
    }

    case 'get_project_deadline': {
      if (!filterProjectId) {
        const scoped = await getScopedProjects();
        const analyses = await Promise.all(scoped.map((p) => analyzeScheduleImpact(p.id)));
        return { deadlineAnalyses: analyses.filter(Boolean) };
      }
      const analysis = await analyzeScheduleImpact(filterProjectId);
      return analysis ?? { error: 'Project not found' };
    }

    case 'create_purchase_requisition': {
      if (!hasPermission(user.role, 'procurement:request', user.customPermissions)) {
        return { error: `Permission denied: ${user.role} cannot create purchase requisitions.` };
      }
      const pid = Number(args.projectId);
      const mid = Number(args.materialId);
      const qty = Number(args.quantity);
      const arrival = String(args.requiredArrivalDate || new Date().toISOString().slice(0, 10));
      const reason = String(args.reason || 'AI Supervisor recommended procurement');

      const [mat] = await db
        .select()
        .from(materials)
        .where(and(eq(materials.id, mid), eq(materials.companyId, user.companyId)))
        .limit(1);
      if (!mat) return { error: `Material ID ${mid} not found.` };

      // Do not raise a second request for a shortage that is already waiting for approval
      const [alreadyWaiting] = await db
        .select()
        .from(purchaseRequisitions)
        .where(
          and(
            eq(purchaseRequisitions.companyId, user.companyId),
            eq(purchaseRequisitions.projectId, pid),
            eq(purchaseRequisitions.materialId, mid),
            eq(purchaseRequisitions.status, 'PENDING_APPROVAL')
          )
        )
        .limit(1);
      if (alreadyWaiting) {
        return {
          error: `Request ${alreadyWaiting.prNumber} for ${mat.name} is already waiting for manager approval. No new request was created.`,
        };
      }

      const prNumber = `PR-AI-${Date.now().toString().slice(-6)}`;
      const [created] = await db
        .insert(purchaseRequisitions)
        .values({
          companyId: user.companyId,
          projectId: pid,
          prNumber,
          materialId: mat.id,
          supplierId: mat.preferredSupplierId,
          recommendedQty: qty,
          unit: mat.unit,
          estimatedUnitCost: mat.standardCost,
          recommendedOrderDate: new Date().toISOString().slice(0, 10),
          requiredArrivalDate: arrival,
          reason,
          source: 'AI_SUPERVISOR',
          status: 'PENDING_APPROVAL',
          requestedBy: `${user.fullName} (via AI Supervisor)`,
        })
        .returning();

      return {
        createdDraftRequisition: created,
        materialName: mat.name,
        note: 'Draft requisition created with status PENDING_APPROVAL. Explicit human manager approval is required before issuing a Purchase Order.',
      };
    }

    default:
      return { error: `Unknown tool ${name}` };
  }
}

export async function runAiSupervisorChat(params: {
  message: string;
  projectId?: number;
  history?: Array<{ role: 'user' | 'model'; text: string }>;
  user: AppUser;
}) {
  const ai = getAiClient();
  const projectHint = params.projectId
    ? `The user is currently inspecting Project ID ${params.projectId}. Prioritize this project unless they ask company-wide questions.`
    : 'The user is on the company-wide operations view.';

  const systemInstruction = `You are the AI assistant inside a construction management app. You help owners, managers and site staff.
RULES:
1. Never invent quantities, stock, suppliers, dates or status. Always call the tools to read real records first. If something is missing, say it is not available.
2. Never suggest buying everything upfront. Base buying advice on task dates, free stock, orders on the way and supplier delivery time.
3. The app shows the records from your tool calls as visual cards next to your answer, with buttons the user can tap. So do NOT repeat lists or tables. Answer in at most 3 short sentences: the conclusion first, then the single most important next step.
4. Use plain everyday words. No jargon (no "MRP", "requisition", "lead time"), no headings, no markdown tables.
5. Only create a purchase request with create_purchase_requisition when the user clearly asks you to. A manager must still approve it.
Current user role: ${params.user.role}. ${projectHint}`;

  const contents: Array<Record<string, unknown>> = [];
  if (params.history && params.history.length > 0) {
    for (const h of params.history.slice(-8)) {
      contents.push({
        role: h.role,
        parts: [{ text: h.text }],
      });
    }
  }
  contents.push({ role: 'user', parts: [{ text: params.message }] });

  const calledTools: Array<{ name: string; summary: string }> = [];
  const blocks: AiBlock[] = [];

  // Multi-step function calling loop (up to 4 tool rounds)
  for (let step = 0; step < 4; step++) {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: contents as never,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: supervisorTools }],
      },
    });

    const fCalls = response.functionCalls;
    if (!fCalls || fCalls.length === 0) {
      return {
        reply: response.text || 'I could not find an answer in the current records.',
        toolsUsed: calledTools,
        blocks: mergeBlocks(blocks),
      };
    }

    const modelContent = response.candidates?.[0]?.content;
    if (modelContent) {
      contents.push(modelContent as unknown as Record<string, unknown>);
    }

    const responseParts: Array<Record<string, unknown>> = [];
    for (const fc of fCalls) {
      const toolName = fc.name ?? '';
      const toolArgs = (fc.args ?? {}) as Record<string, unknown>;
      const result = await executeSupervisorTool(toolName, toolArgs, params.user);
      blocks.push(...blocksFromTool(toolName, result));
      calledTools.push({
        name: toolName,
        summary: Object.keys(toolArgs).length ? JSON.stringify(toolArgs) : 'company scope',
      });
      responseParts.push({
        functionResponse: {
          id: fc.id,
          name: toolName,
          response: { result },
        },
      });
    }

    contents.push({ role: 'user', parts: responseParts });
  }

  return {
    reply: 'That needed too many steps. Try asking about one project or one material.',
    toolsUsed: calledTools,
    blocks: mergeBlocks(blocks),
  };
}


// ─────────────────────────────────────────────────────────────────────────────
// Visual answers
//
// Every tool result is also turned into a "block": a small, typed piece of data
// that the app draws as a card (with buttons) instead of plain text. Blocks are
// built here from database records, never written by the model, so the numbers
// on a card are always the real ones.
// ─────────────────────────────────────────────────────────────────────────────

export type AiBlock =
  | {
      type: 'buy';
      items: Array<{
        projectId: number;
        projectName: string;
        materialId: number;
        materialName: string;
        unit: string;
        have: number;
        incoming: number;
        need: number;
        buyQty: number;
        orderBy: string | null;
        neededBy: string | null;
        status: string;
        pendingRequestQty: number;
        supplierId: number | null;
        reason: string;
        calculationBreakdown: unknown;
      }>;
    }
  | {
      type: 'orders';
      items: Array<{
        poNumber: string;
        supplier: string;
        project: string;
        expected: string;
        status: string;
        late: boolean;
        amount: number;
      }>;
    }
  | {
      type: 'stock';
      items: Array<{ material: string; where: string; free: number; min: number; unit: string; low: boolean }>;
    }
  | {
      type: 'deadline';
      items: Array<{
        projectId: number;
        projectName: string;
        progress: number;
        deadline: string;
        forecast: string;
        onTime: boolean;
        slipDays: number;
        delayedTasks: number;
      }>;
    }
  | {
      type: 'tasks';
      items: Array<{ project: string; name: string; start: string; end: string; progress: number; status: string }>;
    }
  | { type: 'suppliers'; items: Array<{ name: string; days: number; onTime: number }> }
  | { type: 'request-created'; prNumber: string; material: string; qty: number; unit: string };

/* eslint-disable @typescript-eslint/no-explicit-any */
function blocksFromTool(name: string, result: any): AiBlock[] {
  if (!result || result.error) return [];
  const today = new Date().toISOString().slice(0, 10);

  switch (name) {
    case 'get_material_forecast': {
      const rows = (result.forecasts ?? []).filter((f: any) => f.recommendedPurchaseQty > 0);
      if (rows.length === 0) return [{ type: 'buy', items: [] }];
      return [
        {
          type: 'buy',
          items: rows.slice(0, 8).map((f: any) => ({
            projectId: f.projectId,
            projectName: f.projectName,
            materialId: f.materialId,
            materialName: f.materialName,
            unit: f.unit,
            have: f.availableStock,
            incoming: f.incomingStock,
            need: f.remainingRequirement,
            buyQty: f.recommendedPurchaseQty,
            orderBy: f.recommendedOrderDate,
            neededBy: f.requiredArrivalDate,
            status: f.status,
            pendingRequestQty: f.pendingRequestQty ?? 0,
            supplierId: f.preferredSupplierId,
            reason: f.reason,
            calculationBreakdown: f.calculationBreakdown,
          })),
        },
      ];
    }
    case 'get_pending_purchase_orders': {
      const rows = result.purchaseOrders ?? [];
      return [
        {
          type: 'orders',
          items: rows.slice(0, 8).map((po: any) => ({
            poNumber: po.poNumber,
            supplier: po.supplier ?? '',
            project: po.project ?? '',
            expected: po.expectedDeliveryDate,
            status: po.status,
            late: po.status === 'OVERDUE' || (po.expectedDeliveryDate && po.expectedDeliveryDate < today),
            amount: po.totalAmount,
          })),
        },
      ];
    }
    case 'get_available_stock': {
      const rows = (result.stock ?? []).map((i: any) => ({
        material: i.materialName ?? '',
        where: i.warehouse ?? '',
        free: i.availableStock,
        min: i.safetyStock,
        unit: i.unit ?? '',
        low: i.availableStock < i.safetyStock,
      }));
      rows.sort((a: any, b: any) => Number(b.low) - Number(a.low));
      return [{ type: 'stock', items: rows.slice(0, 8) }];
    }
    case 'get_project_deadline': {
      const list = result.deadlineAnalyses ?? (result.projectId ? [result] : []);
      return [
        {
          type: 'deadline',
          items: list.map((a: any) => ({
            projectId: a.projectId,
            projectName: a.projectName,
            progress: a.avgProgress ?? 0,
            deadline: a.plannedCompletionDate,
            forecast: a.forecastCompletionDate,
            onTime: !!a.willMeetDeadline,
            slipDays: a.estimatedSlipDays ?? 0,
            delayedTasks: (a.delayedTasks ?? []).length,
          })),
        },
      ];
    }
    case 'get_project_schedule': {
      const rows = (result.tasks ?? []).filter((t: any) => t.status !== 'COMPLETED');
      rows.sort((a: any, b: any) => String(a.plannedStart).localeCompare(String(b.plannedStart)));
      return [
        {
          type: 'tasks',
          items: rows.slice(0, 6).map((t: any) => ({
            project: t.project ?? '',
            name: t.name,
            start: t.plannedStart,
            end: t.plannedEnd,
            progress: t.progressPct,
            status: t.status,
          })),
        },
      ];
    }
    case 'get_supplier_information': {
      const rows = [...(result.suppliers ?? [])].sort((a: any, b: any) => b.onTimeRatePct - a.onTimeRatePct);
      return [
        {
          type: 'suppliers',
          items: rows.slice(0, 6).map((sup: any) => ({
            name: sup.companyName,
            days: sup.avgLeadTimeDays,
            onTime: Math.round(sup.onTimeRatePct),
          })),
        },
      ];
    }
    case 'create_purchase_requisition': {
      const c = result.createdDraftRequisition;
      if (!c) return [];
      return [
        { type: 'request-created', prNumber: c.prNumber, material: result.materialName ?? '', qty: c.recommendedQty, unit: c.unit },
      ];
    }
    default:
      return [];
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** If a tool ran more than once, keep only its latest card. */
function mergeBlocks(blocks: AiBlock[]): AiBlock[] {
  const byType = new Map<string, AiBlock>();
  for (const b of blocks) byType.set(b.type, b);
  return Array.from(byType.values());
}

export type AiQuickKind = 'buy' | 'late' | 'deadline' | 'stock' | 'today';

/**
 * One-tap answers. These read the records directly (no language model), so they
 * are instant, always available and always exact.
 */
export async function runAiQuick(params: { kind: AiQuickKind; projectId?: number; user: AppUser }) {
  const args: Record<string, unknown> = params.projectId ? { projectId: params.projectId } : {};
  const tool = {
    buy: 'get_material_forecast',
    late: 'get_pending_purchase_orders',
    deadline: 'get_project_deadline',
    stock: 'get_available_stock',
    today: 'get_project_schedule',
  }[params.kind];

  const result = await executeSupervisorTool(tool, args, params.user);
  let blocks = blocksFromTool(tool, result);
  let reply = '';
  const first = blocks[0];
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

  if (first?.type === 'buy') {
    const open = first.items.filter((i) => i.pendingRequestQty === 0).length;
    reply =
      first.items.length === 0
        ? 'Nothing to buy right now. Stock and orders on the way cover the plan.'
        : open === 0
          ? 'Everything needed is already requested and waiting for approval.'
          : `${open} material${open === 1 ? '' : 's'} to order.`;
  } else if (first?.type === 'orders') {
    const late = first.items.filter((i) => i.late);
    blocks = [{ type: 'orders', items: late }];
    reply = late.length === 0 ? 'No late deliveries.' : `${late.length} deliver${late.length === 1 ? 'y is' : 'ies are'} late.`;
  } else if (first?.type === 'deadline') {
    const lateOnes = first.items.filter((i) => !i.onTime).length;
    reply =
      first.items.length === 0
        ? 'No projects found.'
        : lateOnes === 0
          ? first.items.length === 1 ? 'On track to finish on time.' : 'All projects are on track.'
          : first.items.length === 1
            ? `Running about ${first.items[0].slipDays} days late.`
            : `${lateOnes} of ${first.items.length} projects are running late.`;
  } else if (first?.type === 'stock') {
    const low = first.items.filter((i) => i.low);
    blocks = [{ type: 'stock', items: low.length > 0 ? low : first.items }];
    reply = low.length === 0 ? 'No stock is below its minimum.' : `${low.length} item${low.length === 1 ? ' is' : 's are'} below minimum.`;
  } else if (first?.type === 'tasks') {
    const now = first.items.filter((t) => t.start <= tomorrow && t.end >= today);
    blocks = [{ type: 'tasks', items: now.length > 0 ? now : first.items.slice(0, 4) }];
    reply = now.length === 0 ? 'Nothing scheduled today. Next up:' : `${now.length} task${now.length === 1 ? '' : 's'} on site now.`;
  }

  return { reply, toolsUsed: [{ name: tool, summary: 'quick' }], blocks };
}
