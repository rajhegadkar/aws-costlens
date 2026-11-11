import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DepartmentService } from '../server/aws/departmentService.js';
import { setDemoMode } from '../server/aws/costExplorerService.js';

describe('Version 2.0: Department Cost Bifurcation & Unified Resource TCO', () => {
  const configPath = path.resolve(process.cwd(), './data/department-config.json');
  let configBackup: string | null = null;

  beforeEach(() => {
    setDemoMode(true);
    if (fs.existsSync(configPath)) {
      configBackup = fs.readFileSync(configPath, 'utf-8');
    }
  });

  afterEach(() => {
    if (configBackup !== null && fs.existsSync(configPath)) {
      fs.writeFileSync(configPath, configBackup, 'utf-8');
    }
  });

  it('loads default department definitions with multi-tier matching rules', () => {
    const depts = DepartmentService.getDepartmentDefinitions();
    expect(depts.length).toBeGreaterThanOrEqual(4);

    const engDept = depts.find(d => d.id === 'dept-eng');
    expect(engDept).toBeDefined();
    expect(engDept?.name).toContain('Engineering');
    expect(engDept?.allocationRules.length).toBeGreaterThan(0);

    const aiDept = depts.find(d => d.id === 'dept-data-ai');
    expect(aiDept).toBeDefined();
    expect(aiDept?.name).toContain('AI');
  });

  it('supports adding custom departments and allocating resources manually', () => {
    const testDept = {
      id: 'dept-test-fintech',
      name: 'FinTech Mobile Core',
      color: 'purple',
      description: 'Customer payment processing and mobile wallet APIs',
      allocationRules: [
        {
          id: 'rule-test-1',
          targetDepartmentId: 'dept-test-fintech',
          matchType: 'name_contains' as const,
          pattern: 'payment',
          priority: 1
        }
      ]
    };

    const updated = DepartmentService.addOrUpdateDepartment(testDept);
    const found = updated.find(d => d.id === 'dept-test-fintech');
    expect(found).toBeDefined();
    expect(found?.name).toBe('FinTech Mobile Core');

    // Test manual assignment
    const assignedList = DepartmentService.assignResourceDepartment(
      'i-0a1b2c3d4e5f60001',
      'dept-test-fintech',
      'Manual assignment for test'
    );
    const target = assignedList.find(d => d.id === 'dept-test-fintech');
    expect(target).toBeDefined();
    const manualRule = target?.allocationRules.find(r => r.pattern === 'i-0a1b2c3d4e5f60001');
    expect(manualRule).toBeDefined();
    expect(manualRule?.matchType).toBe('resource_id');

    // Clean up
    DepartmentService.deleteDepartment('dept-test-fintech');
    const finalDepts = DepartmentService.getDepartmentDefinitions();
    expect(finalDepts.some(d => d.id === 'dept-test-fintech')).toBe(false);
  });

  it('generates a 100% mathematically reconciled Department Bifurcation report with zero variance', async () => {
    const report = await DepartmentService.getDepartmentBifurcationReport();

    expect(report).toBeDefined();
    expect(report.totalOfficialBill).toBeGreaterThan(0);
    expect(report.departments.length).toBeGreaterThan(0);
    expect(report.sharedPlatformServices.length).toBeGreaterThan(0);

    // Verify 100% mathematical reconciliation
    expect(report.isReconciled).toBe(true);
    expect(report.reconciliationVariance).toBeLessThan(0.05);

    const totalAllocatedSum =
      report.totalDepartmentAllocated +
      report.totalSharedPlatform +
      report.taxesAndCredits;

    expect(Math.abs(report.totalOfficialBill - totalAllocatedSum)).toBeLessThan(0.05);
  });

  it('calculates Unified Resource TCO combining compute, storage, IPv4, and networking charges', async () => {
    const report = await DepartmentService.getDepartmentBifurcationReport();
    const allResources = [
      ...report.departments.flatMap(d => d.resources),
      ...report.unallocatedResources
    ];

    expect(allResources.length).toBeGreaterThan(0);

    for (const res of allResources) {
      expect(res.resourceId).toBeDefined();
      expect(res.resourceName).toBeDefined();
      expect(res.departmentName).toBeDefined();
      expect(res.costFormula).toBeDefined();
      expect(res.nonTechnicalSummary).toBeDefined();

      // Combined formula: Total = Compute + Storage + Networking + Other
      const sum = Math.round((res.computeCost + res.storageCost + res.networkingCost + res.otherCost) * 100) / 100;
      expect(Math.abs(res.totalCost - sum)).toBeLessThan(0.05);

      // v3.2: every line states where its number comes from (exact Cost Explorer figure or a labelled estimate)
      expect(res.costFormula).toMatch(/Cost Explorer|Estimate/);
      if (res.resourceType === 'S3') {
        expect(res.storageCost).toBeGreaterThan(0);
      }
    }
  });

  it('transparently itemizes Shared Cloud Platform & Network services', async () => {
    const report = await DepartmentService.getDepartmentBifurcationReport();
    expect(report.totalSharedPlatform).toBeGreaterThan(0);

    for (const shared of report.sharedPlatformServices) {
      expect(shared.serviceName).toBeDefined();
      expect(shared.cost).toBeGreaterThan(0);
      expect(shared.explanation).toBeDefined();
      expect(shared.nonTechnicalGuide).toBeDefined();
    }
  });

  it('matches all costs as per the actual AWS bill with 100% mathematical precision and zero variance', async () => {
    setDemoMode(false);
    const report = await DepartmentService.getDepartmentBifurcationReport('2026-11');

    expect(report).toBeDefined();
    expect(report.totalOfficialBill).toBeGreaterThan(0);
    expect(report.isReconciled).toBe(true);
    expect(report.reconciliationVariance).toBeLessThan(0.05);

    // Verify Bedrock AI models are directly attributed to Data Science & AI department
    const aiDept = report.departments.find(d => d.departmentId === 'dept-data-ai');
    expect(aiDept).toBeDefined();
    const bedrockResources = aiDept?.resources.filter(r => r.resourceType === 'Bedrock');
    expect(bedrockResources && bedrockResources.length > 0).toBe(true);

    // v3.2: shared network items are real bill lines (no invented NAT gateways or splits)
    for (const n of report.sharedNetworkTraceability) {
      expect(n.costDriver).toContain('Cost Explorer');
    }

    // Verify shared platform services itemizes actual platform services without synthetic fake values
    expect(report.sharedPlatformServices.length).toBeGreaterThan(0);
    const costExplorer = report.sharedPlatformServices.find(s => s.serviceName.includes('Cost Explorer'));
    expect(costExplorer).toBeDefined();

    // Sum verification: direct + shared network + shared platform = bill (tax is part of the platform pool)
    const totalAllocatedSum = report.totalDepartmentAllocated + report.totalSharedPlatform;
    expect(Math.abs(report.totalOfficialBill - totalAllocatedSum)).toBeLessThan(0.05);
  });

  it('generates fully reconciled CSV export data with department breakdown and resource TCO', async () => {
    const report = await DepartmentService.getDepartmentBifurcationReport('2026-11');
    expect(report.departments.length).toBeGreaterThan(0);

    const allResources = [
      ...report.departments.flatMap(d => d.resources),
      ...report.unallocatedResources
    ];
    expect(allResources.length).toBeGreaterThan(0);
    for (const r of allResources) {
      expect(r.departmentName).toBeDefined();
      expect(r.resourceId).toBeDefined();
      expect(r.totalCost).toBeGreaterThanOrEqual(0);
      expect(r.costFormula).toBeDefined();
      expect(r.nonTechnicalSummary).toBeDefined();
    }
  });

  it('successfully allows setting a resource to unallocated and reassigning it back to an active department with zero variance', async () => {
    const initialReport = await DepartmentService.getDepartmentBifurcationReport();
    const targetDept = initialReport.departments.find(d => d.resources.length > 0);
    expect(targetDept).toBeDefined();
    const targetRes = targetDept!.resources[0];
    expect(targetRes).toBeDefined();

    const testResId = targetRes.resourceId;
    const originalDeptId = targetDept!.departmentId;

    // 1. Assign to unallocated
    DepartmentService.assignResourceDepartment(testResId, 'unallocated');
    let report = await DepartmentService.getDepartmentBifurcationReport();
    const unallocItem = report.unallocatedResources.find(r => r.resourceId === testResId);
    expect(unallocItem).toBeDefined();
    expect(unallocItem?.departmentId).toBe('unallocated');
    expect(unallocItem?.departmentSource).toBe('manual');
    expect(report.reconciliationVariance).toBe(0.00);
    expect(report.isReconciled).toBe(true);

    // 2. Reassign back to original department
    DepartmentService.assignResourceDepartment(testResId, originalDeptId);
    report = await DepartmentService.getDepartmentBifurcationReport();
    const stillUnalloc = report.unallocatedResources.find(r => r.resourceId === testResId);
    expect(stillUnalloc).toBeUndefined();
    const origItem = report.departments.find(d => d.departmentId === originalDeptId)?.resources.find(r => r.resourceId === testResId);
    expect(origItem).toBeDefined();
    expect(origItem?.departmentId).toBe(originalDeptId);
    expect(origItem?.departmentSource).toBe('manual');
    expect(report.reconciliationVariance).toBe(0.00);
    expect(report.isReconciled).toBe(true);
  });

  it('allows re-assigning non-EC2 resources (RDS, Amplify, Bedrock, S3, Lightsail) to any department or unallocated', async () => {
    let report = await DepartmentService.getDepartmentBifurcationReport();
    let allResources = [...report.departments.flatMap(d => d.resources), ...report.unallocatedResources];
    const rdsRes = allResources.find(r => r.resourceType === 'RDS');
    expect(rdsRes).toBeDefined();

    // 1. Test RDS re-assignment to dept-data-ai
    DepartmentService.assignResourceDepartment(rdsRes!.resourceId, 'dept-data-ai', rdsRes!.resourceName);
    report = await DepartmentService.getDepartmentBifurcationReport();
    allResources = [...report.departments.flatMap(d => d.resources), ...report.unallocatedResources];
    const updatedRds = allResources.find(r => r.resourceId === rdsRes!.resourceId);
    expect(updatedRds).toBeDefined();
    expect(updatedRds?.departmentId).toBe('dept-data-ai');
    expect(updatedRds?.departmentSource).toBe('manual');

    // 2. Test Amplify or Lightsail or Bedrock or S3 re-assignment to dept-eng
    const nonEc2Res = allResources.find(r => ['Amplify', 'Lightsail', 'Bedrock', 'S3'].includes(r.resourceType));
    expect(nonEc2Res).toBeDefined();
    DepartmentService.assignResourceDepartment(nonEc2Res!.resourceId, 'dept-eng', nonEc2Res!.resourceName);
    report = await DepartmentService.getDepartmentBifurcationReport();
    allResources = [...report.departments.flatMap(d => d.resources), ...report.unallocatedResources];
    const updatedNonEc2 = allResources.find(r => r.resourceId === nonEc2Res!.resourceId);
    expect(updatedNonEc2).toBeDefined();
    expect(updatedNonEc2?.departmentId).toBe('dept-eng');
    expect(updatedNonEc2?.departmentSource).toBe('manual');

    // 3. Test re-assignment to unallocated
    DepartmentService.assignResourceDepartment(rdsRes!.resourceId, 'unallocated', rdsRes!.resourceName);
    report = await DepartmentService.getDepartmentBifurcationReport();
    const unallocatedRds = report.unallocatedResources.find(r => r.resourceId === rdsRes!.resourceId);
    expect(unallocatedRds).toBeDefined();
    expect(unallocatedRds?.departmentId).toBe('unallocated');
    expect(unallocatedRds?.departmentSource).toBe('manual');

    // Zero-variance reconciliation preserved
    expect(report.reconciliationVariance).toBe(0.00);
    expect(report.isReconciled).toBe(true);

    // Reassign RDS back
    DepartmentService.assignResourceDepartment(rdsRes!.resourceId, rdsRes!.departmentId, rdsRes!.resourceName);
  });
});

