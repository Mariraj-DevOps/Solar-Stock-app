import { eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  companies,
  users,
  projects,
  workOrders,
  suppliers,
  materials,
  boqItems,
  warehouses,
  stockBalances,
  stockTransactions,
  projectPhases,
  tasks,
  taskMaterialRequirements,
  purchaseRequisitions,
  purchaseOrders,
  purchaseOrderItems,
  workers,
  progressUpdates,
  expenses,
  notifications,
  projectDocuments,
} from './schema.ts';

function isoDaysFromNow(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

let seedPromise: Promise<{ id: number; name: string; code: string }> | null = null;

export async function ensureCompanySeeded() {
  if (seedPromise) return seedPromise;
  seedPromise = runSeed().catch((err) => {
    seedPromise = null;
    throw err;
  });
  return seedPromise;
}

// Best-effort upgrade for databases created before company branding existed.
// If the runtime SQL user is not allowed to alter tables this is skipped, and
// the columns must be added with `npx drizzle-kit push --config src/db/drizzle.config.ts`.
async function ensureBrandingColumns() {
  try {
    await db.execute(sql`ALTER TABLE companies ADD COLUMN IF NOT EXISTS brand_color text`);
    await db.execute(sql`ALTER TABLE companies ADD COLUMN IF NOT EXISTS logo_url text`);
  } catch (err) {
    console.warn('Could not auto-add company branding columns (run drizzle-kit push):', err);
  }
}

async function runSeed() {
  await ensureBrandingColumns();
  const existing = await db.select().from(companies).limit(1);
  if (existing.length > 0) {
    return existing[0];
  }

  // Create primary company (marked clearly as Demo Construction Organization)
  const [company] = await db
    .insert(companies)
    .values({
      code: 'SOLAR-DESIGNS-01',
      name: 'Solar Designs Pvt Ltd.',
      gstin: '33AABCS8421K1Z5',
      address: '42 Anna Salai, Guindy Industrial Corridor, Chennai 600032',
      currency: 'INR',
      isDemoData: true,
      logoUrl: '/assets/aistudio/solar_designs_clean_logo_bf464b07.png',
    })
    .onConflictDoNothing()
    .returning();

  if (!company) {
    const retry = await db.select().from(companies).limit(1);
    return retry[0];
  }

  // Seed realistic demo staff roster across roles
  await db
    .insert(users)
    .values([
      {
        uid: 'demo-pm-rajesh',
        companyId: company.id,
        email: 'rajesh.kumar@apexbuilders.demo',
        fullName: 'Rajesh Kumar (Demo PM)',
        role: 'PROJECT_MANAGER',
        phone: '+91 98401 22310',
      },
      {
        uid: 'demo-sup-karthik',
        companyId: company.id,
        email: 'karthik.v@apexbuilders.demo',
        fullName: 'Karthik Venkat (Demo Site Supervisor)',
        role: 'SITE_SUPERVISOR',
        phone: '+91 98401 44512',
      },
      {
        uid: 'demo-store-meena',
        companyId: company.id,
        email: 'meena.s@apexbuilders.demo',
        fullName: 'Meena Sundaram (Demo Storekeeper)',
        role: 'STOREKEEPER',
        phone: '+91 98401 55219',
      },
      {
        uid: 'demo-proc-arjun',
        companyId: company.id,
        email: 'arjun.nair@apexbuilders.demo',
        fullName: 'Arjun Nair (Demo Procurement)',
        role: 'PROCUREMENT_MANAGER',
        phone: '+91 98401 66701',
      },
      {
        uid: 'demo-eng-divya',
        companyId: company.id,
        email: 'divya.menon@apexbuilders.demo',
        fullName: 'Divya Menon (Demo Structural Engineer)',
        role: 'ENGINEER',
        phone: '+91 98401 77823',
      },
    ])
    .onConflictDoNothing();

  // Seed 3 concurrent construction projects
  const insertedProjects = await db
    .insert(projects)
    .values([
      {
        companyId: company.id,
        projectCode: 'PRJ-2026-001',
        name: 'Orion Tech Park — Tower B',
        clientName: 'Orion Commercial Estates Pvt Ltd',
        clientContact: 'Suresh Menon · +91 98410 88210',
        description: '12-storey Grade-A commercial IT tower with 2-level basement parking, post-tensioned slabs, and MEP core.',
        buildingType: 'Commercial High-Rise',
        buildingAreaSqft: 148000,
        numFloors: 12,
        budget: 48500000,
        actualSpend: 24950000,
        managerName: 'Rajesh Kumar',
        assignedEngineers: 'Divya Menon, Pranav Rao',
        assignedSupervisors: 'Karthik Venkat, Senthil M.',
        siteAddress: 'Plot 14, OMR IT Expressway, Sholinganallur, Chennai',
        latitude: 12.901,
        longitude: 80.2279,
        startDate: isoDaysFromNow(-95),
        plannedCompletionDate: isoDaysFromNow(115),
        workOrderRef: 'WO-OCE-2026-104',
        status: 'ACTIVE',
        isDemo: true,
      },
      {
        companyId: company.id,
        projectCode: 'PRJ-2026-002',
        name: 'Marina Crest Residential Enclave',
        clientName: 'Crestline Homes LLP',
        clientContact: 'Ananya Iyer · +91 98409 33194',
        description: 'G+6 luxury residential apartment block (42 units) with rooftop solar deck and sewage treatment plant.',
        buildingType: 'Residential Multi-Family',
        buildingAreaSqft: 64500,
        numFloors: 7,
        budget: 21800000,
        actualSpend: 14200000,
        managerName: 'Rajesh Kumar',
        assignedEngineers: 'Divya Menon',
        assignedSupervisors: 'Senthil M.',
        siteAddress: '18 East Coast Road, Neelankarai, Chennai',
        latitude: 12.9492,
        longitude: 80.2547,
        startDate: isoDaysFromNow(-120),
        plannedCompletionDate: isoDaysFromNow(42),
        workOrderRef: 'WO-CHL-2026-089',
        status: 'DELAYED',
        isDemo: true,
      },
      {
        companyId: company.id,
        projectCode: 'PRJ-2026-003',
        name: 'Sri Balaji Cold-Chain Warehouse',
        clientName: 'Balaji Logistics Infrastructure',
        clientContact: 'V. Narayanan · +91 98402 11900',
        description: 'Pre-engineered industrial warehouse with high-load tremix flooring, dock levellers, and fire-fighting ring.',
        buildingType: 'Industrial & Logistics',
        buildingAreaSqft: 82000,
        numFloors: 2,
        budget: 19200000,
        actualSpend: 4100000,
        managerName: 'Rajesh Kumar',
        assignedEngineers: 'Pranav Rao',
        assignedSupervisors: 'Karthik Venkat',
        siteAddress: 'SIPCOT Industrial Park Phase II, Sriperumbudur',
        latitude: 12.9675,
        longitude: 79.9419,
        startDate: isoDaysFromNow(-30),
        plannedCompletionDate: isoDaysFromNow(160),
        workOrderRef: 'WO-BLI-2026-017',
        status: 'ACTIVE',
        isDemo: true,
      },
    ])
    .returning();

  const [prj1, prj2, prj3] = insertedProjects;

  // Seed Suppliers
  const insertedSuppliers = await db
    .insert(suppliers)
    .values([
      {
        companyId: company.id,
        supplierCode: 'SUP-001',
        companyName: 'UltraBuild Cement & Aggregates Ltd',
        contactPerson: 'M. Subramanian',
        phone: '+91 98400 10112',
        email: 'dispatch@ultrabuild.demo',
        address: 'Ambattur Industrial Estate, Chennai',
        gstin: '33AAACU1234D1Z2',
        suppliedCategories: 'Cement, Sand, Aggregate, Bricks',
        paymentTerms: 'Net 30',
        avgLeadTimeDays: 3,
        onTimeRatePct: 95.4,
        rating: 4.7,
      },
      {
        companyId: company.id,
        supplierCode: 'SUP-002',
        companyName: 'Deccan TMT Steel & Structural Co.',
        contactPerson: 'R. Gopalakrishnan',
        phone: '+91 98400 20234',
        email: 'orders@deccantmt.demo',
        address: 'Manali Steel Yard, Chennai',
        gstin: '33AAACD5678E1Z9',
        suppliedCategories: 'Steel, Hardware, Binding Wire',
        paymentTerms: 'Net 21',
        avgLeadTimeDays: 5,
        onTimeRatePct: 84.0,
        rating: 4.1,
      },
      {
        companyId: company.id,
        supplierCode: 'SUP-003',
        companyName: 'VoltLine Electricals & Switchgear',
        contactPerson: 'K. Deepa',
        phone: '+91 98400 30345',
        email: 'projects@voltline.demo',
        address: 'Guindy Electrical Hub, Chennai',
        gstin: '33AAACV9012F1Z4',
        suppliedCategories: 'Electrical cables, Electrical components, PVC pipes',
        paymentTerms: 'Net 30',
        avgLeadTimeDays: 6,
        onTimeRatePct: 91.2,
        rating: 4.5,
      },
      {
        companyId: company.id,
        supplierCode: 'SUP-004',
        companyName: 'Kajaria & Apex Architectural Finishes',
        contactPerson: 'Nikhil Sharma',
        phone: '+91 98400 40456',
        email: 'b2b@apexfinishes.demo',
        address: 'Porur Showroom & Depot, Chennai',
        gstin: '33AAACK3456G1Z1',
        suppliedCategories: 'Tiles, Granite, Paint, Primer, Plumbing fittings',
        paymentTerms: 'Net 45',
        avgLeadTimeDays: 7,
        onTimeRatePct: 88.5,
        rating: 4.3,
      },
    ])
    .returning();

  const [supCement, supSteel, supElec, supFinish] = insertedSuppliers;

  // Seed Material Master Catalog
  const insertedMaterials = await db
    .insert(materials)
    .values([
      {
        companyId: company.id,
        materialCode: 'MAT-CEM-53',
        name: 'OPC 53 Grade Cement (50kg)',
        category: 'Cement',
        brand: 'UltraTech',
        specification: 'IS 12269 OPC 53 Grade, 50kg moisture-sealed bags',
        unit: 'Bags',
        sku: 'CEM-OPC53-50',
        barcode: '8901425001012',
        minStock: 180,
        safetyStock: 120,
        reorderLeadDays: 3,
        standardCost: 410,
        preferredSupplierId: supCement.id,
      },
      {
        companyId: company.id,
        materialCode: 'MAT-STL-16',
        name: 'Fe-550D TMT Steel Bar 16mm',
        category: 'Steel',
        brand: 'JSW Neosteel',
        specification: 'IS 1786 Fe-550D Seismic Grade, 12m length',
        unit: 'Tonnes',
        sku: 'STL-TMT16-550D',
        barcode: '8901425002019',
        minStock: 8,
        safetyStock: 5,
        reorderLeadDays: 5,
        standardCost: 62500,
        preferredSupplierId: supSteel.id,
      },
      {
        companyId: company.id,
        materialCode: 'MAT-SND-MS',
        name: 'Washed M-Sand (Zone II)',
        category: 'Sand',
        brand: 'QuarryGrade',
        specification: 'IS 383 Zone II Double-Washed Concrete Sand',
        unit: 'Cu.m',
        sku: 'SND-MSAND-Z2',
        barcode: '8901425003016',
        minStock: 35,
        safetyStock: 20,
        reorderLeadDays: 2,
        standardCost: 1850,
        preferredSupplierId: supCement.id,
      },
      {
        companyId: company.id,
        materialCode: 'MAT-AGG-20',
        name: '20mm Crushed Blue Metal Aggregate',
        category: 'Aggregate',
        brand: 'QuarryGrade',
        specification: 'IS 383 Graded 20mm Angular Crushed Stone',
        unit: 'Cu.m',
        sku: 'AGG-20MM-BM',
        barcode: '8901425004013',
        minStock: 40,
        safetyStock: 25,
        reorderLeadDays: 2,
        standardCost: 1450,
        preferredSupplierId: supCement.id,
      },
      {
        companyId: company.id,
        materialCode: 'MAT-BRK-AAC',
        name: 'AAC Autoclaved Blocks (600x200x150mm)',
        category: 'Bricks',
        brand: 'Aerocon',
        specification: 'Compressive strength > 4 N/mm², density 600 kg/m³',
        unit: 'Pieces',
        sku: 'BRK-AAC-150',
        barcode: '8901425005010',
        minStock: 600,
        safetyStock: 400,
        reorderLeadDays: 4,
        standardCost: 68,
        preferredSupplierId: supCement.id,
      },
      {
        companyId: company.id,
        materialCode: 'MAT-ELC-25',
        name: '2.5 sq.mm FRLS Copper Cable (90m Coil)',
        category: 'Electrical cables',
        brand: 'Polycab',
        specification: 'IS 694 Flame Retardant Low Smoke 1100V',
        unit: 'Rolls',
        sku: 'ELC-FRLS-25',
        barcode: '8901425006017',
        minStock: 30,
        safetyStock: 18,
        reorderLeadDays: 6,
        standardCost: 2450,
        preferredSupplierId: supElec.id,
      },
      {
        companyId: company.id,
        materialCode: 'MAT-PVC-25',
        name: '25mm Heavy-Duty PVC Conduit Pipe (3m)',
        category: 'PVC pipes',
        brand: 'Finolex',
        specification: 'IS 9537 Part 3 HMS Rigid PVC Conduit',
        unit: 'Metres',
        sku: 'PVC-COND-25',
        barcode: '8901425007014',
        minStock: 400,
        safetyStock: 250,
        reorderLeadDays: 5,
        standardCost: 42,
        preferredSupplierId: supElec.id,
      },
      {
        companyId: company.id,
        materialCode: 'MAT-TIL-VIT',
        name: '600x600mm Double-Charged Vitrified Tiles',
        category: 'Tiles',
        brand: 'Kajaria',
        specification: 'Nano-polished, 1.44 sq.m per box (4 pcs)',
        unit: 'Boxes',
        sku: 'TIL-VIT-600',
        barcode: '8901425008011',
        minStock: 120,
        safetyStock: 80,
        reorderLeadDays: 7,
        standardCost: 890,
        preferredSupplierId: supFinish.id,
      },
      {
        companyId: company.id,
        materialCode: 'MAT-PNT-EMU',
        name: 'Premium Exterior WeatherShield Emulsion',
        category: 'Paint',
        brand: 'Asian Paints',
        specification: 'Apex Ultima Anti-Algal 20L Drum',
        unit: 'Litres',
        sku: 'PNT-EXT-ULT',
        barcode: '8901425009018',
        minStock: 200,
        safetyStock: 100,
        reorderLeadDays: 5,
        standardCost: 340,
        preferredSupplierId: supFinish.id,
      },
    ])
    .returning();

  const [mCement, mSteel, mSand, mAgg, mAac, mCable, mPvc, mTiles, mPaint] = insertedMaterials;

  // Seed Warehouses (Central + Site Stores)
  const insertedWarehouses = await db
    .insert(warehouses)
    .values([
      {
        companyId: company.id,
        projectId: null,
        code: 'WH-CENTRAL-01',
        name: 'Central Logistics Warehouse — Guindy',
        warehouseType: 'CENTRAL_WAREHOUSE',
        locationAddress: 'Guindy Industrial Hub, Chennai',
        storekeeperName: 'Meena Sundaram',
      },
      {
        companyId: company.id,
        projectId: prj1.id,
        code: 'WH-PRJ-001',
        name: 'Orion Tower B — On-Site Store',
        warehouseType: 'SITE_STORE',
        locationAddress: 'Plot 14, OMR Sholinganallur',
        storekeeperName: 'Meena Sundaram',
      },
      {
        companyId: company.id,
        projectId: prj2.id,
        code: 'WH-PRJ-002',
        name: 'Marina Crest — Site Material Yard',
        warehouseType: 'SITE_STORE',
        locationAddress: '18 ECR, Neelankarai',
        storekeeperName: 'Senthil M.',
      },
      {
        companyId: company.id,
        projectId: prj3.id,
        code: 'WH-PRJ-003',
        name: 'Balaji Cold-Chain — Site Store',
        warehouseType: 'SITE_STORE',
        locationAddress: 'SIPCOT Sriperumbudur',
        storekeeperName: 'Karthik Venkat',
      },
    ])
    .returning();

  const [whCentral, whPrj1, whPrj2, whPrj3] = insertedWarehouses;

  // Seed Stock Balances + Matching Immutable Ledger Transactions
  const initialStocks = [
    // Orion Tower B (Project 1) — Cement short for upcoming slab pour, Steel tight, PVC overstocked
    { wh: whPrj1, prj: prj1.id, mat: mCement, phys: 220, res: 40 }, // Available 180
    { wh: whPrj1, prj: prj1.id, mat: mSteel, phys: 6.5, res: 2.0 }, // Available 4.5t
    { wh: whPrj1, prj: prj1.id, mat: mSand, phys: 52, res: 10 },
    { wh: whPrj1, prj: prj1.id, mat: mAgg, phys: 60, res: 12 },
    { wh: whPrj1, prj: prj1.id, mat: mAac, phys: 950, res: 150 },
    { wh: whPrj1, prj: prj1.id, mat: mCable, phys: 18, res: 4 },
    { wh: whPrj1, prj: prj1.id, mat: mPvc, phys: 1850, res: 100 }, // Excess stock example
    // Marina Crest (Project 2) — Finishing stage, Tiles & Paint critically low
    { wh: whPrj2, prj: prj2.id, mat: mCement, phys: 140, res: 20 },
    { wh: whPrj2, prj: prj2.id, mat: mTiles, phys: 45, res: 15 }, // Low vs task need
    { wh: whPrj2, prj: prj2.id, mat: mPaint, phys: 80, res: 20 },
    { wh: whPrj2, prj: prj2.id, mat: mCable, phys: 12, res: 4 },
    // Balaji Warehouse (Project 3) — Foundation & Excavation
    { wh: whPrj3, prj: prj3.id, mat: mCement, phys: 340, res: 60 },
    { wh: whPrj3, prj: prj3.id, mat: mSteel, phys: 11, res: 3 },
    { wh: whPrj3, prj: prj3.id, mat: mAgg, phys: 95, res: 20 },
    // Central Warehouse buffer
    { wh: whCentral, prj: null, mat: mCement, phys: 160, res: 0 },
    { wh: whCentral, prj: null, mat: mSteel, phys: 4, res: 0 },
    { wh: whCentral, prj: null, mat: mCable, phys: 25, res: 0 },
  ];

  for (const s of initialStocks) {
    await db.insert(stockBalances).values({
      companyId: company.id,
      warehouseId: s.wh.id,
      projectId: s.prj,
      materialId: s.mat.id,
      physicalQty: s.phys,
      reservedQty: s.res,
    });
    await db.insert(stockTransactions).values({
      companyId: company.id,
      warehouseId: s.wh.id,
      projectId: s.prj,
      materialId: s.mat.id,
      txType: 'OPENING',
      quantity: s.phys,
      balanceAfter: s.phys,
      unitCost: s.mat.standardCost,
      referenceType: 'OPENING_AUDIT',
      referenceCode: `OPN-${s.wh.code}`,
      notes: 'Verified opening warehouse balance (Demo dataset)',
      createdBy: 'meena.s@apexbuilders.demo',
    });
  }

  // Add realistic recent consumption & wastage ledger transactions
  await db.insert(stockTransactions).values([
    {
      companyId: company.id,
      warehouseId: whPrj1.id,
      projectId: prj1.id,
      materialId: mCement.id,
      txType: 'CONSUMPTION',
      quantity: -85,
      balanceAfter: 220,
      unitCost: mCement.standardCost,
      referenceType: 'TASK',
      referenceCode: 'T-004',
      notes: '6th Floor Column Concreting Batch #2',
      createdBy: 'karthik.v@apexbuilders.demo',
    },
    {
      companyId: company.id,
      warehouseId: whPrj2.id,
      projectId: prj2.id,
      materialId: mTiles.id,
      txType: 'WASTAGE',
      quantity: -6,
      balanceAfter: 45,
      unitCost: mTiles.standardCost,
      referenceType: 'SITE_INSPECTION',
      referenceCode: 'WST-019',
      notes: 'Breakage during 4th floor tile cutting & handling',
      createdBy: 'senthil.m@apexbuilders.demo',
    },
  ]);

  // Seed Work Orders
  await db.insert(workOrders).values([
    {
      companyId: company.id,
      projectId: prj1.id,
      woNumber: 'WO-OCE-2026-104',
      clientName: 'Orion Commercial Estates Pvt Ltd',
      scopeOfWork: 'Complete civil, structural RCC superstructure (12 floors), blockwork, plastering, and core MEP rough-in for Tower B.',
      contractValue: 48500000,
      completedValue: 26190000,
      startDate: isoDaysFromNow(-95),
      completionDeadline: isoDaysFromNow(115),
      milestones: [
        { name: 'Basement & Podium Slab', targetDate: isoDaysFromNow(-45), pctWeight: 25, completed: true },
        { name: 'Floors 1–6 RCC Core', targetDate: isoDaysFromNow(-5), pctWeight: 30, completed: true },
        { name: 'Floors 7–12 Structure & Masonry', targetDate: isoDaysFromNow(55), pctWeight: 25, completed: false },
        { name: 'MEP Rough-In & Handover', targetDate: isoDaysFromNow(115), pctWeight: 20, completed: false },
      ],
      deliverables: 'As-built structural drawings, cube test reports, MEP pressure test certificates.',
      materialSpecs: 'OPC 53 Grade UltraTech/Coromandel, Fe-550D JSW/Tata Steel, IS 383 M-Sand.',
      paymentConditions: '15% mobilization, monthly RA bills within 14 days, 5% retention.',
      delayPenalties: '0.25% of contract value per week of unexcused delay, capped at 5%.',
      revisionNumber: 2,
      status: 'ACTIVE',
    },
    {
      companyId: company.id,
      projectId: prj2.id,
      woNumber: 'WO-CHL-2026-089',
      clientName: 'Crestline Homes LLP',
      scopeOfWork: 'Turnkey civil, architectural finishing, vitrified flooring, painting, electrical & plumbing commissioning for 42 units.',
      contractValue: 21800000,
      completedValue: 14606000,
      startDate: isoDaysFromNow(-120),
      completionDeadline: isoDaysFromNow(42),
      milestones: [
        { name: 'Superstructure Complete', targetDate: isoDaysFromNow(-40), pctWeight: 45, completed: true },
        { name: 'Internal Plastering & Conduiting', targetDate: isoDaysFromNow(-8), pctWeight: 20, completed: true },
        { name: 'Flooring & Exterior Painting', targetDate: isoDaysFromNow(22), pctWeight: 20, completed: false },
        { name: 'Snagging & Handover', targetDate: isoDaysFromNow(42), pctWeight: 15, completed: false },
      ],
      deliverables: 'Occupancy readiness pack, waterproofing warranty, electrical safety audit.',
      materialSpecs: 'Kajaria Double-Charged Tiles, Polycab FRLS Cables, Asian Paints Apex Ultima.',
      paymentConditions: 'Milestone-linked payments net 15 days.',
      delayPenalties: 'INR 45,000 per day beyond grace window of 7 days.',
      revisionNumber: 1,
      status: 'AT_RISK',
    },
    {
      companyId: company.id,
      projectId: prj3.id,
      woNumber: 'WO-BLI-2026-017',
      clientName: 'Balaji Logistics Infrastructure',
      scopeOfWork: 'Excavation, heavy-duty isolated footings, pedestal columns, grade slab and dock apron.',
      contractValue: 19200000,
      completedValue: 4416000,
      startDate: isoDaysFromNow(-30),
      completionDeadline: isoDaysFromNow(160),
      milestones: [
        { name: 'Site Grading & Excavation', targetDate: isoDaysFromNow(-5), pctWeight: 20, completed: true },
        { name: 'Footings & Pedestals', targetDate: isoDaysFromNow(35), pctWeight: 35, completed: false },
        { name: 'Tremix Industrial Floor', targetDate: isoDaysFromNow(110), pctWeight: 30, completed: false },
        { name: 'Inspection & Handover', targetDate: isoDaysFromNow(160), pctWeight: 15, completed: false },
      ],
      deliverables: 'Plate load test certificate, floor flatness Fmin report.',
      materialSpecs: 'M30 Ready/Site-mix concrete, Fe-550D steel, IS 383 crushed aggregates.',
      paymentConditions: 'Monthly RA billing.',
      delayPenalties: '0.5% per week capped at 5%.',
      revisionNumber: 1,
      status: 'ACTIVE',
    },
  ]);

  // Seed BOQ Items
  await db.insert(boqItems).values([
    {
      companyId: company.id,
      projectId: prj1.id,
      revisionNumber: 2,
      itemCode: 'BOQ-01.01',
      category: 'Structural RCC',
      description: 'M35 Grade RCC for 7th–12th Floor Slabs & Beams (OPC 53 Cement Component)',
      materialId: mCement.id,
      unit: 'Bags',
      quantity: 2800,
      rate: 410,
      amount: 1148000,
      linkedPhase: 'Structural work',
      approvalStatus: 'APPROVED',
      approvedBy: 'divya.menon@apexbuilders.demo',
    },
    {
      companyId: company.id,
      projectId: prj1.id,
      revisionNumber: 2,
      itemCode: 'BOQ-01.02',
      category: 'Reinforcement Steel',
      description: 'Supply, cutting & bending Fe-550D 16mm TMT Reinforcement Bars',
      materialId: mSteel.id,
      unit: 'Tonnes',
      quantity: 48,
      rate: 62500,
      amount: 3000000,
      linkedPhase: 'Structural work',
      approvalStatus: 'APPROVED',
      approvedBy: 'divya.menon@apexbuilders.demo',
    },
    {
      companyId: company.id,
      projectId: prj1.id,
      revisionNumber: 2,
      itemCode: 'BOQ-02.01',
      category: 'Masonry',
      description: '150mm AAC Block Partition & External Masonry Walls',
      materialId: mAac.id,
      unit: 'Pieces',
      quantity: 9500,
      rate: 68,
      amount: 646000,
      linkedPhase: 'Brickwork',
      approvalStatus: 'APPROVED',
      approvedBy: 'divya.menon@apexbuilders.demo',
    },
    {
      companyId: company.id,
      projectId: prj1.id,
      revisionNumber: 2,
      itemCode: 'BOQ-03.01',
      category: 'Electrical',
      description: '2.5 sq.mm FRLS Copper Circuit Wiring for Floors 1–6',
      materialId: mCable.id,
      unit: 'Rolls',
      quantity: 140,
      rate: 2450,
      amount: 343000,
      linkedPhase: 'Electrical work',
      approvalStatus: 'APPROVED',
      approvedBy: 'divya.menon@apexbuilders.demo',
    },
    {
      companyId: company.id,
      projectId: prj2.id,
      revisionNumber: 1,
      itemCode: 'BOQ-M-04.01',
      category: 'Flooring',
      description: '600x600mm Double-Charged Vitrified Tile Flooring (42 Flats)',
      materialId: mTiles.id,
      unit: 'Boxes',
      quantity: 620,
      rate: 890,
      amount: 551800,
      linkedPhase: 'Flooring',
      approvalStatus: 'APPROVED',
      approvedBy: 'divya.menon@apexbuilders.demo',
    },
    {
      companyId: company.id,
      projectId: prj2.id,
      revisionNumber: 1,
      itemCode: 'BOQ-M-05.01',
      category: 'Painting',
      description: 'Two-coat Exterior WeatherShield Emulsion across East & West Elevations',
      materialId: mPaint.id,
      unit: 'Litres',
      quantity: 540,
      rate: 340,
      amount: 183600,
      linkedPhase: 'Painting',
      approvalStatus: 'APPROVED',
      approvedBy: 'divya.menon@apexbuilders.demo',
    },
  ]);

  // Seed WBS Project Phases & Tasks
  const insertedPhases = await db
    .insert(projectPhases)
    .values([
      { projectId: prj1.id, name: 'Structural work', sequenceOrder: 4, plannedStartDate: isoDaysFromNow(-40), plannedEndDate: isoDaysFromNow(28), status: 'IN_PROGRESS' },
      { projectId: prj1.id, name: 'Brickwork', sequenceOrder: 5, plannedStartDate: isoDaysFromNow(5), plannedEndDate: isoDaysFromNow(48), status: 'NOT_STARTED' },
      { projectId: prj1.id, name: 'Electrical work', sequenceOrder: 6, plannedStartDate: isoDaysFromNow(14), plannedEndDate: isoDaysFromNow(65), status: 'NOT_STARTED' },
      { projectId: prj2.id, name: 'Flooring', sequenceOrder: 9, plannedStartDate: isoDaysFromNow(-6), plannedEndDate: isoDaysFromNow(16), status: 'DELAYED' },
      { projectId: prj2.id, name: 'Painting', sequenceOrder: 10, plannedStartDate: isoDaysFromNow(8), plannedEndDate: isoDaysFromNow(30), status: 'NOT_STARTED' },
      { projectId: prj3.id, name: 'Foundation', sequenceOrder: 3, plannedStartDate: isoDaysFromNow(-5), plannedEndDate: isoDaysFromNow(32), status: 'IN_PROGRESS' },
    ])
    .returning();

  const [ph1Struct, ph1Brick, ph1Elec, ph2Floor, ph2Paint, ph3Found] = insertedPhases;

  const insertedTasks = await db
    .insert(tasks)
    .values([
      {
        companyId: company.id,
        projectId: prj1.id,
        phaseId: ph1Struct.id,
        phaseName: 'Structural work',
        taskCode: 'OTB-T01',
        name: '7th Floor Slab Shuttering & Rebar Binding',
        description: 'Formwork erection and 16mm TMT reinforcement placement for 7th floor post-tensioned slab.',
        plannedStartDate: isoDaysFromNow(-4),
        plannedEndDate: isoDaysFromNow(5),
        actualStartDate: isoDaysFromNow(-4),
        assignedStaff: 'Karthik Venkat',
        requiredWorkforce: 24,
        requiredSkills: 'Bar Benders, Shuttering Carpenters',
        requiredEquipment: 'Tower Crane TC-2, Bar Bending Machine',
        priority: 'CRITICAL',
        progressPct: 62,
        status: 'IN_PROGRESS',
        isCriticalPath: true,
        isMilestone: false,
      },
      {
        companyId: company.id,
        projectId: prj1.id,
        phaseId: ph1Struct.id,
        phaseName: 'Structural work',
        taskCode: 'OTB-T02',
        name: '7th & 8th Floor Slab Concrete Pour',
        description: 'M35 concrete placement, vibration and curing for Floors 7 and 8.',
        plannedStartDate: isoDaysFromNow(5),
        plannedEndDate: isoDaysFromNow(14),
        assignedStaff: 'Karthik Venkat',
        requiredWorkforce: 18,
        requiredSkills: 'Concrete Masons, Pump Operators',
        requiredEquipment: 'Boom Concrete Pump, Needle Vibrators',
        priority: 'CRITICAL',
        progressPct: 0,
        status: 'NOT_STARTED',
        isCriticalPath: true,
        isMilestone: true,
      },
      {
        companyId: company.id,
        projectId: prj1.id,
        phaseId: ph1Brick.id,
        phaseName: 'Brickwork',
        taskCode: 'OTB-T03',
        name: 'Floors 3–5 AAC Block Partition Masonry',
        description: '150mm AAC block laying with polymer modified mortar.',
        plannedStartDate: isoDaysFromNow(8),
        plannedEndDate: isoDaysFromNow(28),
        assignedStaff: 'Senthil M.',
        requiredWorkforce: 16,
        requiredSkills: 'Masons, Helpers',
        requiredEquipment: 'Material Hoist, Laser Levels',
        priority: 'HIGH',
        progressPct: 15,
        status: 'IN_PROGRESS',
        isCriticalPath: false,
        isMilestone: false,
      },
      {
        companyId: company.id,
        projectId: prj1.id,
        phaseId: ph1Elec.id,
        phaseName: 'Electrical work',
        taskCode: 'OTB-T04',
        name: 'Floors 1–4 Electrical Conduiting & Cable Pulling',
        description: '25mm PVC concealed conduit routing and 2.5 sq.mm FRLS copper wire pulling.',
        plannedStartDate: isoDaysFromNow(14),
        plannedEndDate: isoDaysFromNow(36),
        assignedStaff: 'Pranav Rao',
        requiredWorkforce: 12,
        requiredSkills: 'Licensed Electricians',
        requiredEquipment: 'Wall Chasers, Draw Tape',
        priority: 'MEDIUM',
        progressPct: 0,
        status: 'NOT_STARTED',
        isCriticalPath: false,
        isMilestone: false,
      },
      {
        companyId: company.id,
        projectId: prj2.id,
        phaseId: ph2Floor.id,
        phaseName: 'Flooring',
        taskCode: 'MCR-T01',
        name: 'Floors 4–6 Vitrified Tile Flooring Installation',
        description: 'Laser-leveled vitrified tile laying across 18 residential units.',
        plannedStartDate: isoDaysFromNow(-6),
        plannedEndDate: isoDaysFromNow(10),
        actualStartDate: isoDaysFromNow(-4),
        assignedStaff: 'Senthil M.',
        requiredWorkforce: 14,
        requiredSkills: 'Tile Masons',
        requiredEquipment: 'Wet Tile Cutters, Leveling Clips',
        priority: 'CRITICAL',
        progressPct: 32,
        status: 'DELAYED',
        delayReason: 'Waiting on pending PO-2026-041 tile batch delivery (overdue by 3 days)',
        isCriticalPath: true,
        isMilestone: true,
      },
      {
        companyId: company.id,
        projectId: prj2.id,
        phaseId: ph2Paint.id,
        phaseName: 'Painting',
        taskCode: 'MCR-T02',
        name: 'Exterior Facade Primer & WeatherShield Coating',
        description: 'Scaffolding setup and 2-coat exterior emulsion painting.',
        plannedStartDate: isoDaysFromNow(9),
        plannedEndDate: isoDaysFromNow(28),
        assignedStaff: 'Senthil M.',
        requiredWorkforce: 12,
        requiredSkills: 'Facade Painters',
        requiredEquipment: 'Suspended Gondola, Airless Sprayer',
        priority: 'HIGH',
        progressPct: 0,
        status: 'NOT_STARTED',
        isCriticalPath: true,
        isMilestone: false,
      },
      {
        companyId: company.id,
        projectId: prj3.id,
        phaseId: ph3Found.id,
        phaseName: 'Foundation',
        taskCode: 'BCW-T01',
        name: 'Isolated Footings & Pedestal Reinforcement (Grid A–F)',
        description: 'PCC bed, footing rebar cage placement, and M30 concrete casting.',
        plannedStartDate: isoDaysFromNow(-3),
        plannedEndDate: isoDaysFromNow(18),
        actualStartDate: isoDaysFromNow(-3),
        assignedStaff: 'Karthik Venkat',
        requiredWorkforce: 20,
        requiredSkills: 'Bar Benders, Concrete Crew',
        requiredEquipment: 'Excavator, Transit Mixer',
        priority: 'HIGH',
        progressPct: 40,
        status: 'IN_PROGRESS',
        isCriticalPath: true,
        isMilestone: true,
      },
    ])
    .returning();

  const [t1, t2, t3, t4, t5, t6, t7] = insertedTasks;

  // Set realistic task dependencies
  await db.update(tasks).set({ dependsOnTaskId: t1.id }).where(eq(tasks.id, t2.id));
  await db.update(tasks).set({ dependsOnTaskId: t2.id }).where(eq(tasks.id, t3.id));
  await db.update(tasks).set({ dependsOnTaskId: t3.id }).where(eq(tasks.id, t4.id));
  await db.update(tasks).set({ dependsOnTaskId: t5.id }).where(eq(tasks.id, t6.id));

  // Seed Task Material Requirements (Drives deterministic schedule-based MRP!)
  await db.insert(taskMaterialRequirements).values([
    // Orion Tower B: 7th Floor Rebar needs 12t steel (4.5t available, 4t incoming -> shortage!)
    { companyId: company.id, projectId: prj1.id, taskId: t1.id, materialId: mSteel.id, plannedQty: 12, actualConsumedQty: 4.5, expectedConsumptionDate: isoDaysFromNow(2) },
    // Orion Tower B: 7th & 8th Slab Pour needs 520 bags cement (180 avail + 100 incoming -> 240+ safety shortage!)
    { companyId: company.id, projectId: prj1.id, taskId: t2.id, materialId: mCement.id, plannedQty: 520, actualConsumedQty: 0, expectedConsumptionDate: isoDaysFromNow(6) },
    { companyId: company.id, projectId: prj1.id, taskId: t2.id, materialId: mSand.id, plannedQty: 48, actualConsumedQty: 0, expectedConsumptionDate: isoDaysFromNow(6) },
    { companyId: company.id, projectId: prj1.id, taskId: t2.id, materialId: mAgg.id, plannedQty: 65, actualConsumedQty: 0, expectedConsumptionDate: isoDaysFromNow(6) },
    // Orion Tower B: Masonry needs 2400 AAC blocks
    { companyId: company.id, projectId: prj1.id, taskId: t3.id, materialId: mAac.id, plannedQty: 2400, actualConsumedQty: 300, expectedConsumptionDate: isoDaysFromNow(10) },
    // Orion Tower B: Electrical needs 65 cable rolls & 400m PVC (PVC is already 1750m available -> overstocked!)
    { companyId: company.id, projectId: prj1.id, taskId: t4.id, materialId: mCable.id, plannedQty: 65, actualConsumedQty: 0, expectedConsumptionDate: isoDaysFromNow(16) },
    { companyId: company.id, projectId: prj1.id, taskId: t4.id, materialId: mPvc.id, plannedQty: 400, actualConsumedQty: 0, expectedConsumptionDate: isoDaysFromNow(16) },
    // Marina Crest: Flooring needs 260 boxes tiles (30 available + 80 overdue PO -> urgent shortage!)
    { companyId: company.id, projectId: prj2.id, taskId: t5.id, materialId: mTiles.id, plannedQty: 260, actualConsumedQty: 75, expectedConsumptionDate: isoDaysFromNow(3) },
    // Marina Crest: Painting needs 320L exterior emulsion (60L available -> order soon)
    { companyId: company.id, projectId: prj2.id, taskId: t6.id, materialId: mPaint.id, plannedQty: 320, actualConsumedQty: 0, expectedConsumptionDate: isoDaysFromNow(11) },
    // Balaji Warehouse: Foundation needs 480 bags cement & 14t steel
    { companyId: company.id, projectId: prj3.id, taskId: t7.id, materialId: mCement.id, plannedQty: 480, actualConsumedQty: 180, expectedConsumptionDate: isoDaysFromNow(8) },
    { companyId: company.id, projectId: prj3.id, taskId: t7.id, materialId: mSteel.id, plannedQty: 14, actualConsumedQty: 4, expectedConsumptionDate: isoDaysFromNow(8) },
  ]);

  // Seed Purchase Orders (Confirmed Pending, Partially Received, and Overdue!)
  const [po1, po2, po3] = await db
    .insert(purchaseOrders)
    .values([
      {
        companyId: company.id,
        projectId: prj1.id,
        poNumber: 'PO-2026-040',
        supplierId: supCement.id,
        orderDate: isoDaysFromNow(-2),
        expectedDeliveryDate: isoDaysFromNow(2),
        subtotal: 82000,
        taxAmount: 14760,
        totalAmount: 96760,
        status: 'PARTIALLY_RECEIVED',
        createdBy: 'arjun.nair@apexbuilders.demo',
        approvedBy: 'rajesh.kumar@apexbuilders.demo',
      },
      {
        companyId: company.id,
        projectId: prj2.id,
        poNumber: 'PO-2026-041',
        supplierId: supFinish.id,
        orderDate: isoDaysFromNow(-11),
        expectedDeliveryDate: isoDaysFromNow(-3), // Overdue by 3 days!
        subtotal: 71200,
        taxAmount: 12816,
        totalAmount: 84016,
        status: 'OVERDUE',
        createdBy: 'arjun.nair@apexbuilders.demo',
        approvedBy: 'rajesh.kumar@apexbuilders.demo',
      },
      {
        companyId: company.id,
        projectId: prj1.id,
        poNumber: 'PO-2026-042',
        supplierId: supSteel.id,
        orderDate: isoDaysFromNow(-3),
        expectedDeliveryDate: isoDaysFromNow(2),
        subtotal: 250000,
        taxAmount: 45000,
        totalAmount: 295000,
        status: 'SENT',
        createdBy: 'arjun.nair@apexbuilders.demo',
        approvedBy: 'rajesh.kumar@apexbuilders.demo',
      },
    ])
    .returning();

  await db.insert(purchaseOrderItems).values([
    // PO-040: 200 bags ordered, 100 received, 100 pending (partial delivery!)
    {
      purchaseOrderId: po1.id,
      materialId: mCement.id,
      orderedQty: 200,
      receivedQty: 100,
      unit: 'Bags',
      unitPrice: 410,
      taxPct: 18,
      lineTotal: 96760,
    },
    // PO-041: 80 boxes vitrified tiles overdue
    {
      purchaseOrderId: po2.id,
      materialId: mTiles.id,
      orderedQty: 80,
      receivedQty: 0,
      unit: 'Boxes',
      unitPrice: 890,
      taxPct: 18,
      lineTotal: 84016,
    },
    // PO-042: 4 tonnes Fe-550D steel arriving in 2 days
    {
      purchaseOrderId: po3.id,
      materialId: mSteel.id,
      orderedQty: 4,
      receivedQty: 0,
      unit: 'Tonnes',
      unitPrice: 62500,
      taxPct: 18,
      lineTotal: 295000,
    },
  ]);

  // Seed Draft Purchase Requisition awaiting manager approval
  await db.insert(purchaseRequisitions).values([
    {
      companyId: company.id,
      projectId: prj1.id,
      prNumber: 'PR-2026-108',
      materialId: mCement.id,
      supplierId: supCement.id,
      recommendedQty: 360,
      unit: 'Bags',
      estimatedUnitCost: 410,
      recommendedOrderDate: isoDaysFromNow(1),
      requiredArrivalDate: isoDaysFromNow(5),
      reason: 'Scheduled 7th & 8th Floor Slab Pour requires 520 bags; 180 available + 100 incoming leaves 240 bag deficit + 120 safety stock.',
      calculationBreakdown: {
        taskDemand: 520,
        availableStock: 180,
        incomingStock: 100,
        safetyStock: 120,
        netShortage: 360,
        leadTimeDays: 3,
      },
      source: 'MRP_ENGINE',
      status: 'PENDING_APPROVAL',
      requestedBy: 'BuildPilot MRP Engine',
    },
    {
      companyId: company.id,
      projectId: prj2.id,
      prNumber: 'PR-2026-109',
      materialId: mPaint.id,
      supplierId: supFinish.id,
      recommendedQty: 360,
      unit: 'Litres',
      estimatedUnitCost: 340,
      recommendedOrderDate: isoDaysFromNow(3),
      requiredArrivalDate: isoDaysFromNow(10),
      reason: 'Exterior Facade Coating begins in 9 days (320L needed); only 60L available + 100L safety buffer.',
      calculationBreakdown: {
        taskDemand: 320,
        availableStock: 60,
        incomingStock: 0,
        safetyStock: 100,
        netShortage: 360,
        leadTimeDays: 5,
      },
      source: 'MRP_ENGINE',
      status: 'PENDING_APPROVAL',
      requestedBy: 'BuildPilot MRP Engine',
    },
  ]);

  // Seed Workforce Allocations
  await db.insert(workers).values([
    {
      companyId: company.id,
      projectId: prj1.id,
      teamName: 'RCC Structural Crew Alpha',
      skillCategory: 'Bar Bending & Formwork',
      contractorName: 'Sri Murugan Civil Contractors',
      supervisorName: 'Karthik Venkat',
      assignedTaskId: t1.id,
      requiredWorkers: 24,
      availableWorkers: 22,
      allocationStatus: 'UNDERSTAFFED',
    },
    {
      companyId: company.id,
      projectId: prj1.id,
      teamName: 'AAC Masonry Squad B',
      skillCategory: 'Blockwork & Plastering',
      contractorName: 'Southern Infra Labour Guild',
      supervisorName: 'Senthil M.',
      assignedTaskId: t3.id,
      requiredWorkers: 16,
      availableWorkers: 16,
      allocationStatus: 'ALLOCATED',
    },
    {
      companyId: company.id,
      projectId: prj2.id,
      teamName: 'Precision Flooring Crew',
      skillCategory: 'Vitrified & Granite Flooring',
      contractorName: 'DecoCraft Finishes',
      supervisorName: 'Senthil M.',
      assignedTaskId: t5.id,
      requiredWorkers: 14,
      availableWorkers: 10,
      allocationStatus: 'STANDBY_MATERIAL',
    },
    {
      companyId: company.id,
      projectId: prj3.id,
      teamName: 'Foundation & Excavation Team',
      skillCategory: 'Heavy RCC Foundation',
      contractorName: 'Sri Murugan Civil Contractors',
      supervisorName: 'Karthik Venkat',
      assignedTaskId: t7.id,
      requiredWorkers: 20,
      availableWorkers: 20,
      allocationStatus: 'ALLOCATED',
    },
  ]);

  // Seed Site Progress Updates
  await db.insert(progressUpdates).values([
    {
      companyId: company.id,
      projectId: prj1.id,
      taskId: t1.id,
      supervisorName: 'Karthik Venkat',
      progressPct: 62,
      workDoneSummary: 'Completed 7th floor North-West bay shuttering and 60% of 16mm bottom steel mesh binding.',
      issuesReported: 'Need additional 3.5t of 16mm Fe-550D bars within 48 hours to finish top mat before consultant inspection.',
      delayHours: 0,
      photoCaption: '7th Floor Slab Rebar Inspection Bay A',
      createdBy: 'karthik.v@apexbuilders.demo',
    },
    {
      companyId: company.id,
      projectId: prj2.id,
      taskId: t5.id,
      supervisorName: 'Senthil M.',
      progressPct: 32,
      workDoneSummary: 'Completed tile laying in Units 401–404; grouting in progress.',
      issuesReported: 'Flooring crew paused in Units 405–408 due to overdue Kajaria tile shipment (PO-2026-041).',
      delayHours: 16,
      photoCaption: 'Unit 403 Vitrified Floor Level Check',
      createdBy: 'senthil.m@apexbuilders.demo',
    },
  ]);

  // Seed Project Expenses
  await db.insert(expenses).values([
    {
      companyId: company.id,
      projectId: prj1.id,
      category: 'Concrete & Cement',
      description: 'M35 Concrete Batching & OPC 53 Bags (6th Floor Pour)',
      vendorName: 'UltraBuild Cement & Aggregates Ltd',
      amount: 642000,
      expenseDate: isoDaysFromNow(-8),
      invoiceRef: 'INV-UB-8841',
      status: 'APPROVED',
      createdBy: 'arjun.nair@apexbuilders.demo',
    },
    {
      companyId: company.id,
      projectId: prj1.id,
      category: 'Equipment Rental',
      description: 'Tower Crane TC-2 Monthly Lease & Operator Charges',
      vendorName: 'Ace Heavy Cranes Pvt Ltd',
      amount: 285000,
      expenseDate: isoDaysFromNow(-5),
      invoiceRef: 'INV-AHC-309',
      status: 'APPROVED',
      createdBy: 'rajesh.kumar@apexbuilders.demo',
    },
    {
      companyId: company.id,
      projectId: prj2.id,
      category: 'Subcontractor Labour',
      description: 'Internal Plastering & Conduiting RA Bill #4',
      vendorName: 'Southern Infra Labour Guild',
      amount: 418000,
      expenseDate: isoDaysFromNow(-6),
      invoiceRef: 'INV-SILG-112',
      status: 'APPROVED',
      createdBy: 'rajesh.kumar@apexbuilders.demo',
    },
  ]);

  // Seed Project Documents (including one verified and one awaiting human verification)
  await db.insert(projectDocuments).values([
    {
      companyId: company.id,
      projectId: prj1.id,
      title: 'Orion Tower B — Structural BOQ Rev 2',
      category: 'BOQ',
      fileName: 'Orion_TowerB_Structural_BOQ_R2.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 842110,
      version: 2,
      extractionStatus: 'ANALYZED',
      verificationStatus: 'VERIFIED',
      extractedData: {
        summary: 'Structural RCC and Masonry BOQ for Floors 1 to 12.',
        boqItems: [
          { description: 'OPC 53 Grade Cement (50kg)', quantity: 2800, unit: 'Bags', estimatedRate: 410 },
          { description: 'Fe-550D TMT Steel Bar 16mm', quantity: 48, unit: 'Tonnes', estimatedRate: 62500 },
        ],
      },
      verifiedBy: 'divya.menon@apexbuilders.demo',
      verifiedAt: new Date(),
      uploadedBy: 'rajesh.kumar@apexbuilders.demo',
    },
    {
      companyId: company.id,
      projectId: prj2.id,
      title: 'Marina Crest — Floor 4–6 Architectural Tile Layout',
      category: 'ARCHITECTURAL_BLUEPRINT',
      fileName: 'MarinaCrest_L4_L6_FlooringPlan_v1.png',
      mimeType: 'image/png',
      fileSizeBytes: 1420500,
      version: 1,
      extractionStatus: 'ANALYZED',
      verificationStatus: 'UNVERIFIED',
      extractedData: {
        summary: 'Typical floor plan for 6 apartments per floor; living/dining specified as 600x600mm vitrified tiles.',
        buildingDimensions: 'Floor plate 9,200 sq.ft net tiled area across levels 4–6',
        materials: [
          { name: '600x600mm Double-Charged Vitrified Tiles', quantity: 260, unit: 'Boxes', specification: 'Nano-polished Ivory' },
          { name: 'Polymer Tile Adhesive', quantity: 145, unit: 'Bags', specification: 'C2TE Grade' },
        ],
      },
      uploadedBy: 'divya.menon@apexbuilders.demo',
    },
  ]);

  // Seed Initial Automated Alerts
  await db.insert(notifications).values([
    {
      companyId: company.id,
      projectId: prj2.id,
      alertType: 'OVERDUE_DELIVERY',
      priority: 'CRITICAL',
      title: 'Overdue PO-2026-041 blocking Marina Crest Flooring',
      message: '80 boxes of 600x600mm Vitrified Tiles from Kajaria & Apex Finishes are 3 days past expected delivery. Critical-path task MCR-T01 is delayed.',
      sourceRef: 'PO-2026-041',
      acknowledged: false,
    },
    {
      companyId: company.id,
      projectId: prj1.id,
      alertType: 'MATERIAL_SHORTAGE',
      priority: 'CRITICAL',
      title: 'Projected Cement Shortage for Orion Tower B Slab Pour',
      message: '7th & 8th Floor Slab Pour (in 6 days) requires 520 bags of OPC 53 Cement. Available stock (180 bags) + confirmed incoming PO-2026-040 (100 bags) leaves a net deficit of 240 bags (+120 safety buffer). Approve PR-2026-108 within 24 hours.',
      sourceRef: 'PR-2026-108',
      acknowledged: false,
    },
    {
      companyId: company.id,
      projectId: prj1.id,
      alertType: 'PARTIAL_DELIVERY',
      priority: 'WARNING',
      title: 'Partial Delivery Recorded on PO-2026-040',
      message: '100 of 200 ordered bags of OPC 53 Cement received at Orion Tower B Site Store. 100 bags remain pending dispatch.',
      sourceRef: 'PO-2026-040',
      acknowledged: false,
    },
    {
      companyId: company.id,
      projectId: prj1.id,
      alertType: 'EXCESS_STOCK',
      priority: 'INFO',
      title: 'Excess PVC Conduit Inventory Detected at Orion Tower B',
      message: '1,750m of 25mm PVC Conduit is available on site vs 400m required for upcoming Electrical phase (4.3x demand). Consider inter-site transfer instead of new purchases.',
      sourceRef: 'MAT-PVC-25',
      acknowledged: false,
    },
  ]);

  return company;
}
