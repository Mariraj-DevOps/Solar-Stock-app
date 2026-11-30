import { relations } from 'drizzle-orm';
import {
  pgTable,
  serial,
  text,
  integer,
  doublePrecision,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';

// 1. Multi-tenant Companies
export const companies = pgTable('companies', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  gstin: text('gstin'),
  address: text('address'),
  currency: text('currency').notNull().default('INR'),
  isDemoData: boolean('is_demo_data').notNull().default(false),
  // White-label branding: each company sets its own colour and logo (Settings → Company)
  brandColor: text('brand_color'),
  logoUrl: text('logo_url'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 2. Users (Linked to Firebase Auth UID + Configurable RBAC)
export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    email: text('email').notNull(),
    fullName: text('full_name').notNull(),
    role: text('role').notNull().default('PROJECT_MANAGER'),
    // Roles: SUPER_ADMIN | COMPANY_ADMIN | PROJECT_MANAGER | SITE_SUPERVISOR | STOREKEEPER | PROCUREMENT_MANAGER | ENGINEER
    customPermissions: jsonb('custom_permissions').$type<string[] | null>(),
    phone: text('phone'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_users_company').on(t.companyId), index('idx_users_email').on(t.email)]
);

// 3. Projects
export const projects = pgTable(
  'projects',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    projectCode: text('project_code').notNull().unique(),
    name: text('name').notNull(),
    clientName: text('client_name').notNull(),
    clientContact: text('client_contact'),
    description: text('description'),
    buildingType: text('building_type').notNull().default('Commercial'),
    buildingAreaSqft: doublePrecision('building_area_sqft').notNull().default(0),
    numFloors: integer('num_floors').notNull().default(1),
    budget: doublePrecision('budget').notNull().default(0),
    actualSpend: doublePrecision('actual_spend').notNull().default(0),
    managerName: text('manager_name'),
    assignedEngineers: text('assigned_engineers'),
    assignedSupervisors: text('assigned_supervisors'),
    siteAddress: text('site_address').notNull(),
    latitude: doublePrecision('latitude').default(13.0827),
    longitude: doublePrecision('longitude').default(80.2707),
    startDate: text('start_date').notNull(),
    plannedCompletionDate: text('planned_completion_date').notNull(),
    actualCompletionDate: text('actual_completion_date'),
    workOrderRef: text('work_order_ref'),
    status: text('status').notNull().default('ACTIVE'),
    // DRAFT | PLANNING | AWAITING_APPROVAL | READY_TO_START | ACTIVE | ON_HOLD | DELAYED | COMPLETED | ARCHIVED
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_projects_company').on(t.companyId), index('idx_projects_status').on(t.status)]
);

// 4. User-Project Assignments (Project-level access control)
export const userProjectAssignments = pgTable(
  'user_project_assignments',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    assignedRole: text('assigned_role').notNull(),
    assignedAt: timestamp('assigned_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_user_project').on(t.userId, t.projectId)]
);

// 5. Project Documents & AI Extraction Review
export const projectDocuments = pgTable(
  'project_documents',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    category: text('category').notNull(),
    // ARCHITECTURAL_BLUEPRINT | STRUCTURAL_BLUEPRINT | ELECTRICAL_BLUEPRINT | PLUMBING_BLUEPRINT | BOQ | WORK_ORDER | PURCHASE_ORDER | TECHNICAL_SPEC | AGREEMENT | SCHEDULE | QUOTATION | INVOICE
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    fileSizeBytes: integer('file_size_bytes').notNull().default(0),
    storagePath: text('storage_path'),
    version: integer('version').notNull().default(1),
    extractionStatus: text('extraction_status').notNull().default('PENDING'),
    // PENDING | ANALYZED | FAILED
    verificationStatus: text('verification_status').notNull().default('UNVERIFIED'),
    // UNVERIFIED | VERIFIED | REJECTED
    extractedData: jsonb('extracted_data').$type<Record<string, unknown> | null>(),
    verifiedBy: text('verified_by'),
    verifiedAt: timestamp('verified_at'),
    uploadedBy: text('uploaded_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_docs_project').on(t.projectId)]
);

// 6. Work Orders (with Revision History)
export const workOrders = pgTable(
  'work_orders',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    woNumber: text('wo_number').notNull(),
    clientName: text('client_name').notNull(),
    scopeOfWork: text('scope_of_work').notNull(),
    contractValue: doublePrecision('contract_value').notNull().default(0),
    completedValue: doublePrecision('completed_value').notNull().default(0),
    startDate: text('start_date').notNull(),
    completionDeadline: text('completion_deadline').notNull(),
    milestones: jsonb('milestones').$type<Array<{ name: string; targetDate: string; pctWeight: number; completed: boolean }>>(),
    deliverables: text('deliverables'),
    materialSpecs: text('material_specs'),
    paymentConditions: text('payment_conditions'),
    delayPenalties: text('delay_penalties'),
    revisionNumber: integer('revision_number').notNull().default(1),
    status: text('status').notNull().default('ACTIVE'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_wo_project').on(t.projectId)]
);

// 7. Suppliers
export const suppliers = pgTable(
  'suppliers',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    supplierCode: text('supplier_code').notNull().unique(),
    companyName: text('company_name').notNull(),
    contactPerson: text('contact_person').notNull(),
    phone: text('phone').notNull(),
    email: text('email').notNull(),
    address: text('address'),
    gstin: text('gstin'),
    suppliedCategories: text('supplied_categories').notNull(),
    paymentTerms: text('payment_terms').notNull().default('Net 30'),
    avgLeadTimeDays: integer('avg_lead_time_days').notNull().default(5),
    onTimeRatePct: doublePrecision('on_time_rate_pct').notNull().default(92),
    rating: doublePrecision('rating').notNull().default(4.3),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_suppliers_company').on(t.companyId)]
);

// 8. Material Master Catalog
export const materials = pgTable(
  'materials',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    materialCode: text('material_code').notNull().unique(),
    name: text('name').notNull(),
    category: text('category').notNull(),
    // Cement | Steel | Sand | Aggregate | Bricks | Tiles | Granite | Marble | Electrical cables | Electrical components | PVC pipes | Plumbing fittings | Paint | Primer | Hardware | Safety materials | Tools | Equipment | Other
    brand: text('brand'),
    specification: text('specification'),
    unit: text('unit').notNull(),
    // Bags | Pieces | Kg | Tonnes | Metres | Kilometres | Litres | Rolls | Sq.ft | Sq.m | Cu.m | Boxes
    sku: text('sku').notNull(),
    barcode: text('barcode'),
    minStock: doublePrecision('min_stock').notNull().default(0),
    safetyStock: doublePrecision('safety_stock').notNull().default(0),
    reorderLeadDays: integer('reorder_lead_days').notNull().default(4),
    standardCost: doublePrecision('standard_cost').notNull().default(0),
    preferredSupplierId: integer('preferred_supplier_id').references(() => suppliers.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_materials_company').on(t.companyId), index('idx_materials_category').on(t.category)]
);

// 9. Bill of Quantities (BOQ)
export const boqItems = pgTable(
  'boq_items',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    revisionNumber: integer('revision_number').notNull().default(1),
    itemCode: text('item_code').notNull(),
    category: text('category').notNull(),
    description: text('description').notNull(),
    materialId: integer('material_id').references(() => materials.id, { onDelete: 'set null' }),
    unit: text('unit').notNull(),
    quantity: doublePrecision('quantity').notNull(),
    rate: doublePrecision('rate').notNull(),
    amount: doublePrecision('amount').notNull(),
    linkedPhase: text('linked_phase'),
    approvalStatus: text('approval_status').notNull().default('DRAFT'),
    // DRAFT | PENDING_APPROVAL | APPROVED
    approvedBy: text('approved_by'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_boq_project').on(t.projectId)]
);

// 10. Warehouses & Project Site Storage Locations
export const warehouses = pgTable(
  'warehouses',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id').references(() => projects.id, { onDelete: 'set null' }),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    warehouseType: text('warehouse_type').notNull().default('SITE_STORE'),
    // CENTRAL_WAREHOUSE | SITE_STORE
    locationAddress: text('location_address'),
    storekeeperName: text('storekeeper_name'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_warehouses_company').on(t.companyId), index('idx_warehouses_project').on(t.projectId)]
);

// 11. Stock Balances (Tracked by Company + Warehouse + Project + Material)
export const stockBalances = pgTable(
  'stock_balances',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    warehouseId: integer('warehouse_id')
      .references(() => warehouses.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id').references(() => projects.id, { onDelete: 'set null' }),
    materialId: integer('material_id')
      .references(() => materials.id, { onDelete: 'cascade' })
      .notNull(),
    physicalQty: doublePrecision('physical_qty').notNull().default(0),
    reservedQty: doublePrecision('reserved_qty').notNull().default(0),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_stock_wh_material').on(t.warehouseId, t.materialId),
    index('idx_stock_project').on(t.projectId),
  ]
);

// 12. Immutable Stock Transactions Ledger
export const stockTransactions = pgTable(
  'stock_transactions',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    warehouseId: integer('warehouse_id')
      .references(() => warehouses.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id').references(() => projects.id, { onDelete: 'set null' }),
    materialId: integer('material_id')
      .references(() => materials.id, { onDelete: 'cascade' })
      .notNull(),
    txType: text('tx_type').notNull(),
    // OPENING | RECEIPT | ISSUE | CONSUMPTION | RETURN | DAMAGE | WASTAGE | TRANSFER_IN | TRANSFER_OUT | ADJUSTMENT | RESERVATION | RELEASE_RESERVATION
    quantity: doublePrecision('quantity').notNull(),
    balanceAfter: doublePrecision('balance_after').notNull(),
    unitCost: doublePrecision('unit_cost').notNull().default(0),
    referenceType: text('reference_type'),
    referenceCode: text('reference_code'),
    notes: text('notes'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_stock_tx_wh_mat').on(t.warehouseId, t.materialId), index('idx_stock_tx_project').on(t.projectId)]
);

// 13. Project Phases & WBS Tasks
export const projectPhases = pgTable(
  'project_phases',
  {
    id: serial('id').primaryKey(),
    projectId: integer('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    sequenceOrder: integer('sequence_order').notNull(),
    plannedStartDate: text('planned_start_date').notNull(),
    plannedEndDate: text('planned_end_date').notNull(),
    status: text('status').notNull().default('NOT_STARTED'),
  },
  (t) => [index('idx_phases_project').on(t.projectId)]
);

export const tasks = pgTable(
  'tasks',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    phaseId: integer('phase_id').references(() => projectPhases.id, { onDelete: 'set null' }),
    phaseName: text('phase_name').notNull(),
    taskCode: text('task_code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    plannedStartDate: text('planned_start_date').notNull(),
    plannedEndDate: text('planned_end_date').notNull(),
    actualStartDate: text('actual_start_date'),
    actualEndDate: text('actual_end_date'),
    assignedStaff: text('assigned_staff'),
    requiredWorkforce: integer('required_workforce').notNull().default(4),
    requiredSkills: text('required_skills'),
    requiredEquipment: text('required_equipment'),
    dependsOnTaskId: integer('depends_on_task_id'),
    priority: text('priority').notNull().default('MEDIUM'),
    // LOW | MEDIUM | HIGH | CRITICAL
    progressPct: integer('progress_pct').notNull().default(0),
    status: text('status').notNull().default('NOT_STARTED'),
    // NOT_STARTED | IN_PROGRESS | DELAYED | COMPLETED | ON_HOLD
    delayReason: text('delay_reason'),
    isCriticalPath: boolean('is_critical_path').notNull().default(false),
    isMilestone: boolean('is_milestone').notNull().default(false),
    baselineApproved: boolean('baseline_approved').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_tasks_project').on(t.projectId), index('idx_tasks_status').on(t.status)]
);

// 14. Task-Material Requirements (MRP Linking)
export const taskMaterialRequirements = pgTable(
  'task_material_requirements',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    taskId: integer('task_id')
      .references(() => tasks.id, { onDelete: 'cascade' })
      .notNull(),
    materialId: integer('material_id')
      .references(() => materials.id, { onDelete: 'cascade' })
      .notNull(),
    plannedQty: doublePrecision('planned_qty').notNull(),
    actualConsumedQty: doublePrecision('actual_consumed_qty').notNull().default(0),
    expectedConsumptionDate: text('expected_consumption_date').notNull(),
  },
  (t) => [index('idx_tmr_project').on(t.projectId), index('idx_tmr_task').on(t.taskId)]
);

// 15. Purchase Requisitions (Drafts created by Procurement Engine / AI Supervisor / Staff)
export const purchaseRequisitions = pgTable(
  'purchase_requisitions',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    prNumber: text('pr_number').notNull().unique(),
    materialId: integer('material_id')
      .references(() => materials.id, { onDelete: 'cascade' })
      .notNull(),
    supplierId: integer('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
    recommendedQty: doublePrecision('recommended_qty').notNull(),
    unit: text('unit').notNull(),
    estimatedUnitCost: doublePrecision('estimated_unit_cost').notNull().default(0),
    recommendedOrderDate: text('recommended_order_date').notNull(),
    requiredArrivalDate: text('required_arrival_date').notNull(),
    reason: text('reason').notNull(),
    calculationBreakdown: jsonb('calculation_breakdown').$type<Record<string, unknown> | null>(),
    source: text('source').notNull().default('MANUAL'),
    // MRP_ENGINE | AI_SUPERVISOR | SITE_REQUEST | MANUAL
    status: text('status').notNull().default('PENDING_APPROVAL'),
    // DRAFT | PENDING_APPROVAL | APPROVED | REJECTED | CONVERTED_TO_PO
    requestedBy: text('requested_by').notNull(),
    approvedBy: text('approved_by'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_pr_project').on(t.projectId), index('idx_pr_status').on(t.status)]
);

// 16. Purchase Orders & Line Items & Goods Receipts (Partial Deliveries)
export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    poNumber: text('po_number').notNull().unique(),
    supplierId: integer('supplier_id')
      .references(() => suppliers.id, { onDelete: 'restrict' })
      .notNull(),
    requisitionId: integer('requisition_id').references(() => purchaseRequisitions.id, {
      onDelete: 'set null',
    }),
    orderDate: text('order_date').notNull(),
    expectedDeliveryDate: text('expected_delivery_date').notNull(),
    actualDeliveryDate: text('actual_delivery_date'),
    subtotal: doublePrecision('subtotal').notNull().default(0),
    taxAmount: doublePrecision('tax_amount').notNull().default(0),
    totalAmount: doublePrecision('total_amount').notNull().default(0),
    invoiceRef: text('invoice_ref'),
    status: text('status').notNull().default('APPROVED'),
    // DRAFT | APPROVED | SENT | PARTIALLY_RECEIVED | RECEIVED | OVERDUE | CANCELLED
    createdBy: text('created_by').notNull(),
    approvedBy: text('approved_by'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_po_project').on(t.projectId), index('idx_po_status').on(t.status)]
);

export const purchaseOrderItems = pgTable(
  'purchase_order_items',
  {
    id: serial('id').primaryKey(),
    purchaseOrderId: integer('purchase_order_id')
      .references(() => purchaseOrders.id, { onDelete: 'cascade' })
      .notNull(),
    materialId: integer('material_id')
      .references(() => materials.id, { onDelete: 'restrict' })
      .notNull(),
    orderedQty: doublePrecision('ordered_qty').notNull(),
    receivedQty: doublePrecision('received_qty').notNull().default(0),
    unit: text('unit').notNull(),
    unitPrice: doublePrecision('unit_price').notNull(),
    taxPct: doublePrecision('tax_pct').notNull().default(18),
    lineTotal: doublePrecision('line_total').notNull(),
  },
  (t) => [index('idx_poi_po').on(t.purchaseOrderId)]
);

export const goodsReceipts = pgTable(
  'goods_receipts',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    purchaseOrderId: integer('purchase_order_id')
      .references(() => purchaseOrders.id, { onDelete: 'cascade' })
      .notNull(),
    purchaseOrderItemId: integer('purchase_order_item_id')
      .references(() => purchaseOrderItems.id, { onDelete: 'cascade' })
      .notNull(),
    warehouseId: integer('warehouse_id')
      .references(() => warehouses.id, { onDelete: 'restrict' })
      .notNull(),
    receivedQty: doublePrecision('received_qty').notNull(),
    damagedQty: doublePrecision('damaged_qty').notNull().default(0),
    invoiceNumber: text('invoice_number'),
    notes: text('notes'),
    receivedBy: text('received_by').notNull(),
    receivedAt: timestamp('received_at').defaultNow().notNull(),
  },
  (t) => [index('idx_grn_po').on(t.purchaseOrderId)]
);

// 17. Workforce Allocation (Execution-focused, NOT attendance)
export const workers = pgTable(
  'workers',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    teamName: text('team_name').notNull(),
    skillCategory: text('skill_category').notNull(),
    contractorName: text('contractor_name').notNull(),
    supervisorName: text('supervisor_name').notNull(),
    assignedTaskId: integer('assigned_task_id').references(() => tasks.id, { onDelete: 'set null' }),
    requiredWorkers: integer('required_workers').notNull().default(6),
    availableWorkers: integer('available_workers').notNull().default(6),
    allocationStatus: text('allocation_status').notNull().default('ALLOCATED'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_workers_project').on(t.projectId)]
);

// 18. Site Progress Updates & Issues (Mobile + Offline-sync capable)
export const progressUpdates = pgTable(
  'progress_updates',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    taskId: integer('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    supervisorName: text('supervisor_name').notNull(),
    progressPct: integer('progress_pct').notNull(),
    workDoneSummary: text('work_done_summary').notNull(),
    issuesReported: text('issues_reported'),
    delayHours: doublePrecision('delay_hours').notNull().default(0),
    photoCaption: text('photo_caption'),
    photoDataUrl: text('photo_data_url'),
    syncedFromOffline: boolean('synced_from_offline').notNull().default(false),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_progress_project').on(t.projectId)]
);

// 19. Project Expenses
export const expenses = pgTable(
  'expenses',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    category: text('category').notNull(),
    description: text('description').notNull(),
    vendorName: text('vendor_name'),
    amount: doublePrecision('amount').notNull(),
    expenseDate: text('expense_date').notNull(),
    invoiceRef: text('invoice_ref'),
    status: text('status').notNull().default('APPROVED'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_expenses_project').on(t.projectId)]
);

// 20. Automated Alerts & Notifications
export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    alertType: text('alert_type').notNull(),
    // MATERIAL_SHORTAGE | LOW_STOCK | OVERDUE_DELIVERY | PARTIAL_DELIVERY | ABNORMAL_CONSUMPTION | TASK_DELAY | DEADLINE_RISK | BUDGET_EXCEEDED | EXCESS_STOCK
    priority: text('priority').notNull().default('WARNING'),
    // INFO | WARNING | CRITICAL
    title: text('title').notNull(),
    message: text('message').notNull(),
    sourceRef: text('source_ref'),
    acknowledged: boolean('acknowledged').notNull().default(false),
    acknowledgedBy: text('acknowledged_by'),
    acknowledgedAt: timestamp('acknowledged_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_notif_company').on(t.companyId), index('idx_notif_ack').on(t.acknowledged)]
);

// 21. Audit Logs
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    userEmail: text('user_email').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    details: jsonb('details').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_audit_company').on(t.companyId)]
);

// Drizzle Relations
export const companiesRelations = relations(companies, ({ many }) => ({
  users: many(users),
  projects: many(projects),
  materials: many(materials),
  suppliers: many(suppliers),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  company: one(companies, { fields: [projects.companyId], references: [companies.id] }),
  workOrders: many(workOrders),
  boqItems: many(boqItems),
  tasks: many(tasks),
  documents: many(projectDocuments),
  purchaseOrders: many(purchaseOrders),
  expenses: many(expenses),
}));

export const purchaseOrdersRelations = relations(purchaseOrders, ({ one, many }) => ({
  project: one(projects, { fields: [purchaseOrders.projectId], references: [projects.id] }),
  supplier: one(suppliers, { fields: [purchaseOrders.supplierId], references: [suppliers.id] }),
  items: many(purchaseOrderItems),
}));

export const purchaseOrderItemsRelations = relations(purchaseOrderItems, ({ one }) => ({
  purchaseOrder: one(purchaseOrders, {
    fields: [purchaseOrderItems.purchaseOrderId],
    references: [purchaseOrders.id],
  }),
  material: one(materials, {
    fields: [purchaseOrderItems.materialId],
    references: [materials.id],
  }),
}));
