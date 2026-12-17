import fs from 'node:fs';
import path from 'node:path';
import {
  DepartmentDefinition,
  DepartmentAllocationRule,
  DepartmentCostSummary,
  ResourceCostItemTCO,
  SharedPlatformServiceItem,
  DepartmentBifurcationReport,
  ResourceInventorySummary,
  SharedNetworkTraceItem,
  ResourceCostComponent,
} from '../../shared/types.js';
import { InventoryService, REGION_USAGE_PREFIX } from './inventoryService.js';
import { HttpError } from '../http.js';
import { CostExplorerService } from './costExplorerService.js';
import { explainService, getFriendlyRegionName } from '../../shared/explanationDictionary.js';

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

const DEFAULT_DEPARTMENTS: DepartmentDefinition[] = [
  {
    id: 'dept-eng',
    name: 'Engineering & Backend',
    color: 'blue',
    description: 'Core application backends, API servers, worker nodes, and main software infrastructure.',
    budget: 85.00,
    allocationRules: [
      { id: 'r1', targetDepartmentId: 'dept-eng', matchType: 'tag', pattern: 'Project=core-platform', priority: 1 },
      { id: 'r2', targetDepartmentId: 'dept-eng', matchType: 'name_prefix', pattern: 'prod-core', priority: 2 },
      { id: 'r3', targetDepartmentId: 'dept-eng', matchType: 'name_contains', pattern: 'backend', priority: 3 },
      { id: 'r4', targetDepartmentId: 'dept-eng', matchType: 'name_contains', pattern: 'api', priority: 4 }
    ]
  },
  {
    id: 'dept-data-ai',
    name: 'Data Science & AI',
    color: 'purple',
    description: 'Artificial intelligence pipelines, model training instances, datasets, and analytics clusters.',
    budget: 50.00,
    allocationRules: [
      { id: 'r5', targetDepartmentId: 'dept-data-ai', matchType: 'tag', pattern: 'Project=ai-inference-gpu', priority: 1 },
      { id: 'r6', targetDepartmentId: 'dept-data-ai', matchType: 'name_contains', pattern: 'ai', priority: 2 },
      { id: 'r7', targetDepartmentId: 'dept-data-ai', matchType: 'name_contains', pattern: 'gpu', priority: 3 },
      { id: 'r8', targetDepartmentId: 'dept-data-ai', matchType: 'name_contains', pattern: 'training', priority: 4 },
      { id: 'r9', targetDepartmentId: 'dept-data-ai', matchType: 'name_contains', pattern: 'dataset', priority: 5 }
    ]
  },
  {
    id: 'dept-web-mkt',
    name: 'Marketing & Web Apps',
    color: 'emerald',
    description: 'Customer portals, marketing websites, public static assets, and CDN delivery storage.',
    budget: 35.00,
    allocationRules: [
      { id: 'r10', targetDepartmentId: 'dept-web-mkt', matchType: 'tag', pattern: 'Project=customer-portal', priority: 1 },
      { id: 'r11', targetDepartmentId: 'dept-web-mkt', matchType: 'name_contains', pattern: 'web', priority: 2 },
      { id: 'r12', targetDepartmentId: 'dept-web-mkt', matchType: 'name_contains', pattern: 'portal', priority: 3 },
      { id: 'r13', targetDepartmentId: 'dept-web-mkt', matchType: 'name_contains', pattern: 'assets', priority: 4 },
      { id: 'r14', targetDepartmentId: 'dept-web-mkt', matchType: 'name_contains', pattern: 'cdn', priority: 5 }
    ]
  },
  {
    id: 'dept-ops',
    name: 'IT Operations & DevOps',
    color: 'amber',
    description: 'Disaster recovery backups, cold archives, staging servers, and infrastructure maintenance.',
    budget: 25.00,
    allocationRules: [
      { id: 'r15', targetDepartmentId: 'dept-ops', matchType: 'tag', pattern: 'Owner=devops', priority: 1 },
      { id: 'r16', targetDepartmentId: 'dept-ops', matchType: 'name_contains', pattern: 'backup', priority: 2 },
      { id: 'r17', targetDepartmentId: 'dept-ops', matchType: 'name_contains', pattern: 'archive', priority: 3 },
      { id: 'r18', targetDepartmentId: 'dept-ops', matchType: 'name_contains', pattern: 'edge', priority: 4 }
    ]
  },
  {
    id: 'dept-corp',
    name: 'Corporate & Internal',
    color: 'rose',
    description: 'Internal corporate tooling, documentation, office services, and employee administrative workloads.',
    budget: 20.00,
    allocationRules: [
      { id: 'r19', targetDepartmentId: 'dept-corp', matchType: 'name_contains', pattern: 'corp', priority: 1 },
      { id: 'r20', targetDepartmentId: 'dept-corp', matchType: 'name_contains', pattern: 'internal', priority: 2 },
      { id: 'r21', targetDepartmentId: 'dept-corp', matchType: 'name_contains', pattern: 'office', priority: 3 }
    ]
  },
  {
    id: 'unallocated',
    name: 'Unallocated / Review',
    color: 'rose',
    description: 'Resources explicitly set aside for review or unassigned.',
    budget: 0,
    allocationRules: []
  }
];

const MAX_DEPARTMENTS = 50;
const MAX_RULES_PER_DEPARTMENT = 200;
const VALID_MATCH_TYPES = new Set(['tag', 'name_prefix', 'name_contains', 'resource_id']);
const VALID_COLORS = new Set(['blue', 'emerald', 'violet', 'amber', 'rose', 'cyan', 'indigo', 'teal', 'orange', 'slate', 'pink', 'lime', 'sky', 'purple', 'green', 'red', 'yellow', 'fuchsia', 'gray']);
const ID_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;

function cloneDefaults(): DepartmentDefinition[] {
  return JSON.parse(JSON.stringify(DEFAULT_DEPARTMENTS));
}

function cleanText(value: unknown, field: string, max: number, required = false): string {
  if (value === undefined || value === null || value === '') {
    if (required) throw new HttpError(400, `Department ${field} is required`);
    return '';
  }
  if (typeof value !== 'string') throw new HttpError(400, `Department ${field} must be text`);
  const v = value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (required && !v) throw new HttpError(400, `Department ${field} is required`);
  if (v.length > max) throw new HttpError(400, `Department ${field} must be at most ${max} characters`);
  return v;
}

export class DepartmentService {
  /**
   * v3.1: strict schema validation for department definitions received from the API.
   * Returns normalised copies; throws HttpError(400) describing the first problem found.
   */
  public static validateDefinitions(input: unknown[]): DepartmentDefinition[] {
    if (!Array.isArray(input)) throw new HttpError(400, 'departments must be an array');
    if (input.length === 0) throw new HttpError(400, 'At least one department is required');
    if (input.length > MAX_DEPARTMENTS) throw new HttpError(400, `At most ${MAX_DEPARTMENTS} departments are allowed`);
    const seen = new Set<string>();
    return input.map((raw: any) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'Each department must be an object');
      const id = cleanText(raw.id, 'id', 64, true);
      if (!ID_PATTERN.test(id)) throw new HttpError(400, 'Department id may only contain letters, digits, dot, dash and underscore');
      if (seen.has(id)) throw new HttpError(400, `Duplicate department id "${id}"`);
      seen.add(id);
      const color = cleanText(raw.color, 'color', 20) || 'slate';
      if (!VALID_COLORS.has(color)) throw new HttpError(400, `Unsupported department color "${color}"`);
      let budget: number | undefined;
      if (raw.budget !== undefined && raw.budget !== null && raw.budget !== '') {
        budget = Number(raw.budget);
        if (!Number.isFinite(budget) || budget < 0 || budget > 1e9) throw new HttpError(400, 'Department budget must be a non-negative number');
      }
      const rulesIn = raw.allocationRules === undefined ? [] : raw.allocationRules;
      if (!Array.isArray(rulesIn)) throw new HttpError(400, 'allocationRules must be an array');
      if (rulesIn.length > MAX_RULES_PER_DEPARTMENT) throw new HttpError(400, `At most ${MAX_RULES_PER_DEPARTMENT} rules per department`);
      const allocationRules = rulesIn.map((r: any, i: number) => {
        if (!r || typeof r !== 'object') throw new HttpError(400, 'Each allocation rule must be an object');
        if (!VALID_MATCH_TYPES.has(r.matchType)) throw new HttpError(400, `Unsupported rule matchType "${String(r.matchType).slice(0, 30)}"`);
        const priority = Number(r.priority ?? i + 1);
        if (!Number.isFinite(priority)) throw new HttpError(400, 'Rule priority must be a number');
        const ruleId = cleanText(r.id, 'rule id', 64) || `rule_${id}_${i + 1}`;
        return {
          id: ruleId,
          targetDepartmentId: id,
          matchType: r.matchType,
          pattern: cleanText(r.pattern, 'rule pattern', 256, true),
          priority,
          ...(r.description ? { description: cleanText(r.description, 'rule description', 300) } : {})
        };
      });
      return {
        id,
        name: cleanText(raw.name, 'name', 80, true),
        color,
        description: cleanText(raw.description, 'description', 500),
        ...(budget !== undefined ? { budget } : {}),
        allocationRules
      } as DepartmentDefinition;
    });
  }

  private static configFilePath: string = path.resolve(process.cwd(), './data/department-config.json');
  private static cachedDefinitions: DepartmentDefinition[] | null = null;

  public static getDepartmentDefinitions(): DepartmentDefinition[] {
    try {
      if (fs.existsSync(this.configFilePath)) {
        const raw = fs.readFileSync(this.configFilePath, 'utf-8');
        if (raw && raw.trim()) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const defaultMap = new Map(DEFAULT_DEPARTMENTS.map(d => [d.id, d.budget]));
            const loaded = parsed
              .filter((d: any) => d && typeof d === 'object' && typeof d.id === 'string')
              .map((d: DepartmentDefinition) => ({
                ...d,
                name: typeof d.name === 'string' ? d.name : d.id,
                // v3.2.6: drop malformed rules from a hand-edited file instead of failing the whole report
                allocationRules: Array.isArray(d.allocationRules)
                  ? d.allocationRules.filter(
                      (r: any) => r && typeof r === 'object' && VALID_MATCH_TYPES.has(r.matchType) && typeof r.pattern === 'string' && r.pattern.trim() !== ''
                    )
                  : [],
                budget: typeof d.budget === 'number' ? d.budget : (defaultMap.get(d.id) ?? 50.00)
              }));
            if (!loaded.some((d: any) => d.id === 'unallocated')) {
              loaded.push({
                id: 'unallocated',
                name: 'Unallocated / Review',
                color: 'rose',
                description: 'Resources explicitly set aside for review or unassigned.',
                budget: 0,
                allocationRules: []
              });
            }
            this.cachedDefinitions = loaded;
            return JSON.parse(JSON.stringify(loaded));
          }
        }
      }
    } catch (err) {
      if (this.cachedDefinitions && this.cachedDefinitions.length > 0) {
        return this.cachedDefinitions;
      }
      console.warn('[DEPARTMENT SERVICE] Error loading custom department config, using defaults:', err);
    }
    return this.cachedDefinitions ? JSON.parse(JSON.stringify(this.cachedDefinitions)) : cloneDefaults();
  }

  public static saveDepartmentDefinitions(depts: DepartmentDefinition[]): void {
    try {
      const dir = path.dirname(this.configFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      // Preserve existing unallocated department definition and rules if not present in depts
      const current = this.getDepartmentDefinitions();
      const existingUnalloc = current.find(d => d.id === 'unallocated');
      const toSave = [...depts];
      if (existingUnalloc && !toSave.some(d => d.id === 'unallocated')) {
        toSave.push(existingUnalloc);
      }
      this.cachedDefinitions = toSave;
      const tmpPath = `${this.configFilePath}.tmp.${Date.now()}`;
      fs.writeFileSync(tmpPath, JSON.stringify(toSave, null, 2), 'utf-8');
      try {
        fs.renameSync(tmpPath, this.configFilePath);
      } catch {
        fs.writeFileSync(this.configFilePath, JSON.stringify(toSave, null, 2), 'utf-8');
        if (fs.existsSync(tmpPath)) {
          try { fs.unlinkSync(tmpPath); } catch {}
        }
      }
    } catch (err) {
      console.error('[DEPARTMENT SERVICE] Error saving department config to disk:', err);
      // v3.1: surface the failure instead of reporting success
      throw new HttpError(500, 'Could not save the department configuration to disk. Check folder permissions.');
    }
  }

  public static addOrUpdateDepartment(dept: DepartmentDefinition): DepartmentDefinition[] {
    const list = this.getDepartmentDefinitions();
    const existingIdx = list.findIndex(d => d.id === dept.id);
    if (existingIdx >= 0) {
      list[existingIdx] = { ...list[existingIdx], ...dept };
    } else {
      list.push(dept);
    }
    this.saveDepartmentDefinitions(list);
    return list.filter(d => d.id !== 'unallocated');
  }

  public static deleteDepartment(deptId: string): DepartmentDefinition[] {
    if (deptId === 'unallocated') {
      return this.getDepartmentDefinitions().filter(d => d.id !== 'unallocated');
    }
    let list = this.getDepartmentDefinitions();
    list = list.filter(d => d.id !== deptId);
    this.saveDepartmentDefinitions(list);
    return list.filter(d => d.id !== 'unallocated');
  }


  public static assignResourceDepartment(
    resourceId: string,
    departmentId: string,
    description?: string
  ): DepartmentDefinition[] {
    const list = this.getDepartmentDefinitions();
    const cleanResId = resourceId.trim().toLowerCase();
    const cleanDesc = description ? description.trim().toLowerCase() : '';

    // Remove any existing manual rule for this exact resource_id or description/name across all departments
    for (const d of list) {
      d.allocationRules = d.allocationRules.filter(
        r => !(
          r.matchType === 'resource_id' &&
          (r.pattern.trim().toLowerCase() === cleanResId ||
           (cleanDesc && r.pattern.trim().toLowerCase() === cleanDesc))
        )
      );
    }

    if (departmentId === 'unallocated') {
      let unallocDept = list.find(d => d.id === 'unallocated');
      if (!unallocDept) {
        unallocDept = {
          id: 'unallocated',
          name: 'Unallocated / Review',
          color: 'rose',
          description: 'Resources explicitly set aside for review or unassigned.',
          budget: 0,
          allocationRules: []
        };
        list.push(unallocDept);
      }
      unallocDept.allocationRules.unshift({
        id: `rule_manual_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        targetDepartmentId: 'unallocated',
        matchType: 'resource_id',
        pattern: resourceId.trim(),
        priority: 0,
        description: description || `Manually marked as unallocated for review`
      });
    } else if (departmentId) {
      const targetDept = list.find(d => d.id === departmentId);
      if (targetDept) {
        targetDept.allocationRules.unshift({
          id: `rule_manual_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          targetDepartmentId: departmentId,
          matchType: 'resource_id',
          pattern: resourceId.trim(),
          priority: 0,
          description: description || `Manually assigned resource ${resourceId}`
        });
      }
    }

    this.saveDepartmentDefinitions(list);
    return list;
  }

  /**
   * Resolves which department a resource belongs to based on:
   * 1. Manual resource_id override (including explicit unallocated overrides)
   * 2. Cost allocation tags (Department, Dept, Team, Project, Owner)
   * 3. Configured allocation rules (by priority)
   * 4. Name/Workload heuristic matching
   */
  private static matchResourceToDepartment(
    resourceId: string,
    resourceName: string,
    tags: Record<string, string> = {},
    departments: DepartmentDefinition[],
    allowHeuristics = true
  ): {
    deptId: string;
    deptName: string;
    deptColor: string;
    source: 'tag' | 'rule' | 'heuristic' | 'manual' | 'unallocated';
  } {
    const lowerId = resourceId.toLowerCase();
    const lowerName = resourceName.toLowerCase();

    // 1. Check exact resource_id manual overrides
    for (const d of departments) {
      for (const r of d.allocationRules) {
        if (
          r.matchType === 'resource_id' &&
          (r.pattern.toLowerCase() === lowerId ||
            r.pattern.toLowerCase() === lowerName ||
            (lowerId.endsWith(':ebs') && r.pattern.toLowerCase() === lowerId.slice(0, -4)))
        ) {
          const targetDeptId = r.targetDepartmentId || d.id;
          if (d.id === 'unallocated' || targetDeptId === 'unallocated') {
            return {
              deptId: 'unallocated',
              deptName: 'Unallocated / Review',
              deptColor: 'rose',
              source: 'manual'
            };
          }
          const targetDept = departments.find(dept => dept.id === targetDeptId) || d;
          return {
            deptId: targetDept.id,
            deptName: targetDept.name,
            deptColor: targetDept.color,
            source: 'manual'
          };
        }
      }
    }

    // 2. Check explicit AWS Tags (e.g. Department, Dept, Team, Project, Owner)
    const tagEntries = Object.entries(tags);
    for (const [tKey, tVal] of tagEntries) {
      const kLower = tKey.toLowerCase();
      const vLower = tVal.toLowerCase();

      // Check if tag value directly names one of our departments
      for (const d of departments) {
        const dLower = d.name.toLowerCase();
        // v3.2: whole-word match only (a short tag value like "e" must not match every department)
        const deptWords = dLower.split(/[^a-z0-9]+/).filter(Boolean);
        const idSuffix = d.id.replace(/^dept-/, '').toLowerCase();
        if (vLower === dLower || (vLower.length >= 2 && deptWords.includes(vLower)) || vLower === idSuffix) {
          return {
            deptId: d.id,
            deptName: d.name,
            deptColor: d.color,
            source: 'tag'
          };
        }
      }

      // Check configured tag rules (e.g. 'Project=customer-portal')
      for (const d of departments) {
        for (const r of d.allocationRules) {
          if (r.matchType === 'tag') {
            const [reqKey, reqVal] = r.pattern.split('=');
            if (reqKey && reqVal) {
              if (kLower === reqKey.trim().toLowerCase() && vLower === reqVal.trim().toLowerCase()) {
                return {
                  deptId: d.id,
                  deptName: d.name,
                  deptColor: d.color,
                  source: 'rule'
                };
              }
            } else if (vLower.includes(r.pattern.toLowerCase())) {
              return {
                deptId: d.id,
                deptName: d.name,
                deptColor: d.color,
                source: 'rule'
              };
            }
          }
        }
      }
    }

    // 3. Check custom rules: name_prefix and name_contains
    for (const d of departments) {
      for (const r of d.allocationRules) {
        const pLower = r.pattern.toLowerCase();
        if (r.matchType === 'name_prefix' && lowerName.startsWith(pLower)) {
          return {
            deptId: d.id,
            deptName: d.name,
            deptColor: d.color,
            source: 'rule'
          };
        }
        if (r.matchType === 'name_contains' && lowerName.includes(pLower)) {
          return {
            deptId: d.id,
            deptName: d.name,
            deptColor: d.color,
            source: 'rule'
          };
        }
      }
    }

    if (!allowHeuristics) {
      return { deptId: 'unallocated', deptName: 'Unallocated / Review', deptColor: 'rose', source: 'unallocated' };
    }

    // 3B. Intelligent Domain & Workload Heuristic Matching
    const combinedStr = `${lowerId} ${lowerName}`;

    // BIM & 3D Engineering (BIM department)
    const bimDept = departments.find(d => d.id === 'dept-web-mkt' || d.id === 'dept-web' || /bim|revit|viewer|3d/i.test(d.name));
    if (bimDept && (/bim|revit|viewer|thatopen|planning|pdf|modelchecker|scantobim|pts3d/i.test(combinedStr))) {
      return {
        deptId: bimDept.id,
        deptName: bimDept.name,
        deptColor: bimDept.color,
        source: 'heuristic'
      };
    }

    // Web & Marketing (BIM or Web Marketing)
    const webDept = departments.find(d => d.id === 'dept-web-mkt' || d.id === 'dept-web' || /web|marketing|portal/i.test(d.name));
    if (webDept && (/mwx|static|ad-banner|banner|frontend|portal|website/i.test(combinedStr))) {
      return {
        deptId: webDept.id,
        deptName: webDept.name,
        deptColor: webDept.color,
        source: 'heuristic'
      };
    }

    // Data Science & AI
    const aiDept = departments.find(d => d.id === 'dept-data-ai' || /ai|data|ml/i.test(d.name));
    if (aiDept && (/mask|timeanalysis|dataset|aiml|model|training|bedrock|claude|titan|analytics/i.test(combinedStr))) {
      return {
        deptId: aiDept.id,
        deptName: aiDept.name,
        deptColor: aiDept.color,
        source: 'heuristic'
      };
    }

    // DevOps & IT Operations
    const opsDept = departments.find(d => d.id === 'dept-ops' || /ops|devops|infra/i.test(d.name));
    if (opsDept && (/gitlab|backup|backeup|cost-reports|report|monitor|nagios|grafana/i.test(combinedStr))) {
      return {
        deptId: opsDept.id,
        deptName: opsDept.name,
        deptColor: opsDept.color,
        source: 'heuristic'
      };
    }

    // Corporate & Internal
    const corpDept = departments.find(d => d.id === 'dept-corp' || /corp|internal|admin/i.test(d.name));
    if (corpDept && (/appstream|office|internal|admin|employee|hr/i.test(combinedStr))) {
      return {
        deptId: corpDept.id,
        deptName: corpDept.name,
        deptColor: corpDept.color,
        source: 'heuristic'
      };
    }

    // Core Engineering & Backend
    const engDept = departments.find(d => d.id === 'dept-eng' || /eng|backend/i.test(d.name));
    if (engDept && (/beanstalk|elasticbeanstalk|sdk|sample|dev|test|stage|api|server|microservice|cluster|my-first/i.test(combinedStr))) {
      return {
        deptId: engDept.id,
        deptName: engDept.name,
        deptColor: engDept.color,
        source: 'heuristic'
      };
    }

    // 4. Default unallocated
    return {
      deptId: 'unallocated',
      deptName: 'Unallocated / Review',
      deptColor: 'rose',
      source: 'unallocated'
    };
  }

  /**
   * v3.2 allocation engine. Every dollar comes from AWS Cost Explorer; nothing is invented.
   *
   * 1. Ground truth = Cost Explorer net cost per service (credits included). Its sum is the bill.
   * 2. Direct allocation, best source first:
   *    a. Cost allocation tags (exact): cost per (tag value, service) from Cost Explorer, mapped to
   *       departments by tag rules / department names. Untagged spend stays Unallocated.
   *    b. No tags: per-resource ESTIMATES from the live inventory (EC2, RDS, S3), capped at the
   *       service's real total; the rest of each service is shown as "Unattributed".
   *    c. Other services are matched to a department by rules on the service name, else Unallocated.
   * 3. Shared services (tax, support, governance, monitoring = platform; VPC/DNS/data transfer =
   *    network) are pooled and split across departments in proportion to their direct spend.
   * 4. Totals add up to the Cost Explorer net total; only cent rounding can remain, and it is shown.
   */
  public static async getDepartmentBifurcationReport(month?: string): Promise<DepartmentBifurcationReport> {
    const departmentsConfig = this.getDepartmentDefinitions();
    const activeDepartmentsConfig = departmentsConfig.filter(d => d.id !== 'unallocated');
    const authStatus = await CostExplorerService.getAuthStatus();

    const [invoice, services] = await Promise.all([
      CostExplorerService.getInvoiceReconciliation(month),
      CostExplorerService.getServices(month)
    ]);

    // Tag keys to try: keys used in tag rules, then ALLOCATION_TAG_KEYS, then common names
    const ruleKeys = activeDepartmentsConfig
      .flatMap(d => d.allocationRules)
      .filter(r => r.matchType === 'tag' && r.pattern.includes('='))
      .map(r => r.pattern.split('=')[0].trim());
    const envKeys = (process.env.ALLOCATION_TAG_KEYS || '').split(',').map(k => k.trim()).filter(Boolean);
    const candidateKeys = Array.from(new Set([...envKeys, ...ruleKeys, 'Department', 'Dept', 'CostCenter', 'Team', 'Project', 'Owner']));
    const tagMatrix = await CostExplorerService.getTagServiceMatrix(candidateKeys, month).catch(() => null);
    const inventory = authStatus.isDemoMode && tagMatrix ? null : await InventoryService.getInventory(false, month).catch(() => null);

    const { daysElapsed, daysInMonth, isCurrentMonth } = monthProgress(invoice.startDate, invoice.endDate, invoice.isCurrentMonthEstimate);
    const runRate = (cost: number) => round2(isCurrentMonth && daysElapsed > 0 ? (cost / daysElapsed) * daysInMonth : cost);

    const resourceItems: ResourceCostItemTCO[] = [];
    const sharedPool: { service: string; cost: number; kind: 'platform' | 'network' }[] = [];

    // v3.2.1: what each service was billed for (compute / storage / networking / other), from usage types
    const svcUsage = authStatus.isDemoMode ? [] : await CostExplorerService.getServiceUsageTypeMatrix(month).catch(() => []);
    const fractions = new Map<string, Record<CostCategory, number>>();
    for (const r of svcUsage) {
      if (r.amount <= 0) continue;
      const f = fractions.get(r.service) || { compute: 0, storage: 0, networking: 0, other: 0 };
      f[classifyUsageType(r.usageType, r.service)] += r.amount;
      fractions.set(r.service, f);
    }
    const splitCost = (service: string, cost: number, forced?: CostCategory) => {
      const zero = { computeCost: 0, storageCost: 0, networkingCost: 0, otherCost: 0 };
      if (forced) return { ...zero, [`${forced}Cost`]: round2(cost) } as typeof zero;
      const f = fractions.get(service);
      const tot = f ? f.compute + f.storage + f.networking + f.other : 0;
      if (!f || tot <= 0) return splitByCategory(service, cost);
      const [c, st, n, o] = largestRemainder(cost, [f.compute / tot, f.storage / tot, f.networking / tot, f.other / tot]);
      return { computeCost: c, storageCost: st, networkingCost: n, otherCost: o };
    };
    const creditComponent = (service: string, amount: number | undefined, account?: string): ResourceCostComponent[] =>
      amount && Math.abs(amount) >= 0.005
        ? [
            {
              service,
              label: 'Credits & discounts',
              amount: round2(amount),
              ...splitCost(service, round2(amount)),
              basis: `Share of ${service} credits, refunds and discounts${account ? ` of account ${account}` : ''} (Cost Explorer record types), in proportion to usage`,
              exact: false
            }
          ]
        : [];

    const pushLine = (args: {
      id: string;
      name: string;
      service: string;
      cost: number;
      match: MatchResult;
      formula: string;
      summary: string;
      region?: string;
      state?: string;
      tags?: Record<string, string>;
      type?: string;
      keepZero?: boolean;
      accountId?: string;
      /** force the whole line into one category (e.g. instance hours are compute) */
      category?: CostCategory;
      label?: string;
      exact?: boolean;
      /** extra parts of the direct cost, added to `cost` */
      extra?: ResourceCostComponent[];
    }) => {
      const base = round2(args.cost);
      const extra = (args.extra || []).filter(c => Math.abs(c.amount) >= 0.005);
      const cost = round2(base + extra.reduce((a, c) => a + c.amount, 0));
      if (Math.abs(cost) < 0.005 && !args.keepZero) return;
      const components: ResourceCostComponent[] = [
        { service: args.service, label: args.label || componentLabel(args.service), amount: base, ...splitCost(args.service, base, args.category), basis: args.formula, exact: !!args.exact },
        ...extra
      ].filter((c, i) => i === 0 || Math.abs(c.amount) >= 0.005);
      const sumOf = (k: 'computeCost' | 'storageCost' | 'networkingCost' | 'otherCost') => round2(components.reduce((a, c) => a + c[k], 0));
      const split = { computeCost: sumOf('computeCost'), storageCost: sumOf('storageCost'), networkingCost: sumOf('networkingCost'), otherCost: sumOf('otherCost') };
      resourceItems.push({
        resourceId: args.id,
        resourceName: args.name,
        resourceType: args.type || resourceTypeFor(args.service),
        departmentId: args.match.deptId,
        departmentName: args.match.deptName,
        departmentColor: args.match.deptColor,
        departmentSource: args.match.source,
        region: args.region || 'multiple',
        regionName: args.region ? getFriendlyRegionName(args.region) : 'All regions',
        ...(args.state ? { state: args.state } : {}),
        ...split,
        totalCost: cost,
        monthlyRunRate: runRate(cost),
        costFormula: args.formula,
        nonTechnicalSummary: args.summary,
        ...(args.tags ? { tags: args.tags } : {}),
        serviceName: args.service,
        ...(args.accountId ? { accountId: args.accountId } : {}),
        components
      });
    };

    const unallocatedMatch: MatchResult = { deptId: 'unallocated', deptName: 'Unallocated / Review', deptColor: 'rose', source: 'unallocated' };
    const allocationMethod: 'tags' | 'inventory-estimate' | 'demo' = authStatus.isDemoMode ? 'demo' : tagMatrix ? 'tags' : 'inventory-estimate';

    // v3.2.1: cost per (linked account, service) - used to keep each account's resources inside that
    // account's real spend and to apply each account's own tax rate
    const [acctMatrix, creditMatrix] = authStatus.isDemoMode
      ? [[], []]
      : await Promise.all([
          CostExplorerService.getAccountServiceMatrix(month).catch(() => []),
          CostExplorerService.getAccountServiceCreditMatrix(month).catch(() => [])
        ]);
    const connectedAccount = authStatus.accountId || 'unknown';
    const scannedAccounts = new Set(inventory?.scannedAccounts || [connectedAccount]);
    const acctOf = (e: { accountId?: string }) => e.accountId || connectedAccount;
    const accountsForService = (service: string, total: number) => {
      const m = new Map<string, number>();
      for (const r of acctMatrix) if (r.service === service) m.set(r.accountId, (m.get(r.accountId) || 0) + r.amount);
      if (m.size === 0) return m;
      // Cost Explorer returns unrounded figures; make them add up to the service total used everywhere
      const entries = Array.from(m.entries()).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
      const rounded = entries.map(([a, v]) => [a, round2(v)] as [string, number]);
      const diff = round2(total - rounded.reduce((x, [, v]) => x + v, 0));
      rounded[0][1] = round2(rounded[0][1] + diff);
      return new Map(rounded);
    };
    const singleAccountOf = (service: string) => {
      const accts = new Set(acctMatrix.filter(r => r.service === service && Math.abs(r.amount) >= 0.005).map(r => r.accountId));
      return accts.size === 1 ? Array.from(accts)[0] : undefined;
    };
    const multiAccount = new Set(acctMatrix.map(r => r.accountId)).size > 1;

    // v3.2.1: exact costs from EVERY active cost allocation tag key that appears on a listed resource
    // (instance, EBS volume, S3 bucket). One cached Cost Explorer call per key.
    const tagMatrices: { tagKey: string; rows: { tagValue: string; service: string; amount: number }[] }[] = [];
    if (!authStatus.isDemoMode && inventory) {
      const active = await CostExplorerService.getActiveTagKeys(month).catch(() => [] as string[]);
      const used = new Set<string>();
      const allTagged = [
        ...(inventory.ec2Instances || []).map(x => x.tags),
        ...(inventory.ebsVolumes || []).map(x => x.tags),
        ...(inventory.s3Buckets || []).map(x => x.tags),
        ...(inventory.rdsInstances || []).map(x => (x as any).tags)
      ];
      for (const t of allTagged) for (const k of Object.keys(t || {})) used.add(k.toLowerCase());
      const keys = active.filter(k => used.has(k.toLowerCase()) || k === tagMatrix?.tagKey);
      for (let i = 0; i < keys.length; i += 4) {
        const batch = await Promise.all(keys.slice(i, i + 4).map(k => CostExplorerService.getTagServiceMatrixForKey(k, month).catch(() => null)));
        for (const m of batch) if (m) tagMatrices.push(m);
      }
    }
    let exactTaggedTotal = 0;

    // Service totals rounded so that they add up to the rounded bill (each service rounded on its own
    // can drift by a cent or two). Uses the unrounded Cost Explorer figures when available.
    const roundedServiceTotals = (() => {
      const unrounded = new Map<string, number>();
      for (const r of acctMatrix) unrounded.set(r.service, (unrounded.get(r.service) || 0) + r.amount);
      const out = new Map(services.map(sv => [sv.serviceName, round2(sv.currentMonth)]));
      if (unrounded.size === 0) return out;
      for (const [name, v] of unrounded) if (out.has(name)) out.set(name, round2(v));
      const exact = Array.from(unrounded.entries()).filter(([n]) => out.has(n));
      // target: the bill total (Cost Explorer by record type), so the report matches it to the cent
      const roundedSum = Array.from(out.values()).reduce((a, v) => a + v, 0);
      const billCents = Math.round((invoice.totalInvoiceAmount || 0) * 100);
      let diffCents = billCents - Math.round(roundedSum * 100);
      if (Math.abs(diffCents) > services.length) diffCents = Math.round((exact.reduce((a, [, v]) => a + v, 0) - Array.from(out.entries()).filter(([n]) => unrounded.has(n)).reduce((a, [, v]) => a + v, 0)) * 100);
      const byError = exact
        .map(([n, v]) => ({ n, err: v - round2(v) }))
        .sort((a, b) => (diffCents > 0 ? b.err - a.err : a.err - b.err));
      for (const { n } of byError) {
        if (diffCents === 0) break;
        const step = diffCents > 0 ? 0.01 : -0.01;
        out.set(n, round2(out.get(n)! + step));
        diffCents -= Math.sign(diffCents);
      }
      return out;
    })();

    for (const svc of services) {
      const total = roundedServiceTotals.get(svc.serviceName) ?? round2(svc.currentMonth);
      if (Math.abs(total) < 0.005) continue;
      const sharedKind = sharedKindFor(svc.serviceName);
      const tagRows = tagMatrix ? tagMatrix.rows.filter(r => r.service === svc.serviceName && r.tagValue) : [];
      const estimates = inventory ? inventoryEstimatesFor(svc.serviceName, inventory) : [];

      // (a) Services with a resource inventory (EC2, EBS/IP, S3, RDS): list EVERY resource.
      //     Exact tag totals (when a cost allocation tag is active) are shared only among the
      //     resources carrying that tag value; the untagged remainder is shared among the rest.
      if (estimates.length > 0 && !sharedKind) {
        const tagKey = tagMatrix?.tagKey;
        const lineCost = new Map<ResourceEstimate, number>();
        const lineBasis = new Map<ResourceEstimate, string>();
        const extraLines: { id: string; name: string; cost: number; formula: string; summary: string; tags?: Record<string, string>; region?: string; accountId?: string }[] = [];
        let taggedTotal = 0;
        const claimed = new Set<ResourceEstimate>();

        // Exact costs from cost allocation tags, resource by resource.
        //  - every tag key/value row of this service is matched to the listed items carrying it
        //  - most specific rows first (fewest items); a less specific row only covers what the more
        //    specific rows did not already explain, so the same spend is never counted twice
        type TItem = { id: string; tags?: Record<string, string>; weight: number; est: ResourceEstimate };
        const items: TItem[] = estimates.flatMap(e =>
          (e.items || [{ id: e.id, tags: e.tags, weight: Math.max(0, e.cost) }]).map(it => ({ ...it, est: e }))
        );
        const hasTag = (it: TItem, key: string, value: string) =>
          Object.entries(it.tags || {}).some(([k, v]) => k.toLowerCase() === key.toLowerCase() && String(v).trim().toLowerCase() === value.toLowerCase());
        const rowsHere = tagMatrices
          .flatMap(m => m.rows.filter(r => r.service === svc.serviceName && r.tagValue && Math.abs(r.amount) >= 0.005).map(r => ({ key: m.tagKey, value: r.tagValue, amount: r.amount })))
          .map(r => ({ ...r, members: items.filter(it => hasTag(it, r.key, r.value)) }))
          .sort((a, b) => a.members.length - b.members.length || b.amount - a.amount);
        const assigned = new Map<TItem, { amount: number; basis: string; exact: boolean }>();
        for (const r of rowsHere) {
          // A tag value with no listed resource stays in the account's pool: its spend may be the same
          // spend another key already priced exactly (one resource, several tags), so it is not added again.
          if (r.members.length === 0) continue;
          const open = r.members.filter(m => !assigned.has(m));
          if (open.length === 0) continue;
          const already = round2(r.members.filter(m => assigned.has(m)).reduce((a, m) => a + assigned.get(m)!.amount, 0));
          const remaining = round2(r.amount - already);
          if (remaining <= 0.005) continue;
          const parts = largestRemainder(remaining, weightsForItems(open));
          const single = open.length === 1 && r.members.length === 1;
          open.forEach((m, i) => {
            assigned.set(m, {
              amount: parts[i],
              exact: single,
              basis: single
                ? `Exact: Cost Explorer ${svc.serviceName} where ${r.key}=${r.value} = $${round2(r.amount).toFixed(2)}`
                : `Exact ${r.key}=${r.value} total $${round2(r.amount).toFixed(2)}${already ? ` less $${already.toFixed(2)} already priced by more specific tags` : ''}, shared across ${open.length} resource(s) by estimated usage`
            });
          });
          taggedTotal = round2(taggedTotal + remaining);
        }
        // per line: the exactly-priced part, and the share of items still to be estimated
        const exactPart = new Map<ResourceEstimate, number>();
        const exactNotes = new Map<ResourceEstimate, string[]>();
        const allExact = new Map<ResourceEstimate, boolean>();
        const residualWeight = new Map<ResourceEstimate, number>();
        for (const e of estimates) {
          const mine = items.filter(it => it.est === e);
          const got = mine.filter(it => assigned.has(it));
          if (got.length) {
            exactPart.set(e, round2(got.reduce((a, it) => a + assigned.get(it)!.amount, 0)));
            exactNotes.set(e, got.map(it => assigned.get(it)!.basis));
            allExact.set(e, got.every(it => assigned.get(it)!.exact));
          }
          const openW = mine.filter(it => !assigned.has(it)).reduce((a, it) => a + Math.max(0, it.weight), 0);
          const totalW = mine.reduce((a, it) => a + Math.max(0, it.weight), 0);
          // an item-less or zero-weight line keeps its whole estimate when nothing of it was priced exactly
          residualWeight.set(e, got.length === 0 ? Math.max(0, e.cost) : totalW > 0 ? Math.max(0, e.cost) * (openW / totalW) : 0);
          if (got.length && (residualWeight.get(e) || 0) < 0.005 && !mine.some(it => !assigned.has(it) && it.weight > 0)) claimed.add(e);
          if (got.length) {
            lineCost.set(e, exactPart.get(e)!);
            lineBasis.set(e, exactNotes.get(e)!.join(' + '));
          }
        }
        exactTaggedTotal = round2(exactTaggedTotal + Array.from(exactPart.values()).reduce((a, v) => a + v, 0));

        const rest = estimates.filter(e => !claimed.has(e) && (residualWeight.get(e) ?? 1) > 0);
        const isEc2Compute = /elastic compute cloud - compute/i.test(svc.serviceName);
        let ec2UsageByAcct: { accountId: string; usageType: string; amount: number }[] | null = null;
        const lineNet = new Map<ResourceEstimate, { amount: number; basis: string }>();
        // EC2 data transfer billed under EC2 for account `a`, moved from the unexplained remainder onto
        // that account's instances in the same region (in proportion to their compute cost)
        const moveDataTransfer = (a: string, available: number) => {
          if (!isEc2Compute || available <= 0.005) return 0;
          const rows = ec2UsageByAcct
            ? ec2UsageByAcct.filter(r => r.accountId === a)
            : !multiAccount
              ? svcUsage.filter(r => r.service === svc.serviceName).map(r => ({ accountId: a, usageType: r.usageType, amount: r.amount }))
              : [];
          const byPrefix = new Map<string, number>();
          for (const r of rows) {
            if (r.amount <= 0 || classifyUsageType(r.usageType, svc.serviceName) !== 'networking') continue;
            const prefix = (r.usageType.match(/^([A-Z0-9]+)-/)?.[1] || 'USE1').toUpperCase();
            byPrefix.set(prefix, round2((byPrefix.get(prefix) || 0) + r.amount));
          }
          let left = round2(available);
          for (const [prefix, dt] of Array.from(byPrefix.entries()).sort((x, y) => y[1] - x[1])) {
            if (left < 0.005) break;
            const inRegion = estimates.filter(
              e => acctOf(e) === a && (lineCost.get(e) || 0) > 0 && (REGION_USAGE_PREFIX[e.region || ''] || '').toUpperCase() === prefix
            );
            if (inRegion.length === 0) continue;
            const amount = round2(Math.min(dt, left));
            const w = inRegion.map(e => lineCost.get(e) || 0);
            const wSum = w.reduce((x, y) => x + y, 0);
            const parts = largestRemainder(amount, w.map(x => x / wSum));
            inRegion.forEach((e, i) => {
              const prev = lineNet.get(e)?.amount || 0;
              lineNet.set(e, {
                amount: round2(prev + parts[i]),
                basis: `Share of ${prefix} EC2 data transfer $${dt.toFixed(2)} (Cost Explorer usage type *DataTransfer*), in proportion to instance cost`
              });
            });
            left = round2(left - amount);
          }
          return round2(available - left);
        };
        const prefixToRegion = new Map(Object.entries(REGION_USAGE_PREFIX).map(([r, p]) => [p.toUpperCase(), r]));
        const remainderLines: { account?: string; amount: number; attributed: number; credit?: number }[] = [];
        let accountCredits = new Map<string, number>();
        const creditOf = new Map<object, number>();
        let attributed = 0;

        // Shares `pool` over resources: never more than their estimates, exact to the cent when scaled
        const shareOver = (list: ResourceEstimate[], pool: number) => {
          const w = (e: ResourceEstimate) => residualWeight.get(e) ?? Math.max(0, e.cost);
          const estSum = round2(list.reduce((a, e) => a + w(e), 0));
          let used = 0;
          if (pool > 0 && estSum > 0) {
            const amounts = estSum >= pool ? largestRemainder(pool, list.map(e => w(e) / estSum)) : list.map(e => round2(w(e)));
            const scaled = estSum > pool;
            list.forEach((e, i) => {
              used = round2(used + amounts[i]);
              const note = `Estimate: ${e.basis}${scaled ? ` (scaled to the ${svc.serviceName} bill${multiAccount ? ` of account ${acctOf(e)}` : ''})` : ''}`;
              const ex = exactPart.get(e) || 0;
              lineCost.set(e, round2(ex + amounts[i]));
              lineBasis.set(e, ex ? `${exactNotes.get(e)!.join(' + ')} + ${note} $${amounts[i].toFixed(2)}` : note);
              if (amounts[i] > 0) allExact.set(e, false);
            });
          }
          return used;
        };

        // EC2 usage for instance types/regions with no listed instance (terminated, or not scanned),
        // per account when Cost Explorer can tell us the account
        type Orphan = { key: string; account?: string; cost: number };
        let orphans: Orphan[] = [];
        if (isEc2Compute) {
          const have = new Set(
            (inventory?.ec2Instances || []).map(i => `${acctOf(i)}|${(REGION_USAGE_PREFIX[i.region] || '').toUpperCase()}:${i.instanceType.toLowerCase()}`)
          );
          const parse = (ut: string) => {
            const m = ut.match(/^(?:([A-Z0-9]+)-)?BoxUsage:([a-z0-9.]+)$/i);
            return m ? `${(m[1] || 'USE1').toUpperCase()}:${m[2].toLowerCase()}` : null;
          };
          const byAcct = await CostExplorerService.getServiceUsageAccountMatrix(svc.serviceName, month).catch(() => null);
          if (byAcct) ec2UsageByAcct = byAcct;
          const agg = new Map<string, Orphan>();
          if (byAcct) {
            for (const r of byAcct) {
              const key = parse(r.usageType);
              if (!key || r.amount <= 0) continue;
              if (scannedAccounts.has(r.accountId) && have.has(`${r.accountId}|${key}`)) continue;
              const k = `${r.accountId}|${key}`;
              const o = agg.get(k) || { key, account: r.accountId, cost: 0 };
              o.cost = round2(o.cost + r.amount);
              agg.set(k, o);
            }
          } else {
            const detail = await CostExplorerService.getServiceDetail(svc.serviceName, month).catch(() => null);
            const haveAny = new Set(Array.from(have).map(h => h.split('|')[1]));
            for (const ut of detail?.usageTypes || []) {
              const key = parse(ut.usageType);
              if (!key || ut.cost <= 0 || haveAny.has(key)) continue;
              const o = agg.get(key) || { key, cost: 0 };
              o.cost = round2(o.cost + ut.cost);
              agg.set(key, o);
            }
          }
          orphans = Array.from(agg.values()).sort((a, b) => b.cost - a.cost);
        }
        const takeOrphans = (account: string | undefined, available: number) => {
          let left = available;
          // Usage that fits entirely first (largest first), so usage already covered elsewhere (for
          // example by an exact tag total) is not wrongly capped into the remainder; then partial.
          const eligible = orphans.filter(o => o.cost > 0 && (account === undefined || o.account === undefined || o.account === account));
          const ordered = [...eligible.filter(o => o.cost <= left + 0.005), ...eligible.filter(o => o.cost > left + 0.005)];
          for (const o of ordered) {
            if (o.cost <= 0 || left < 0.005) continue;
            if (o.cost > left + 0.005 && ordered.some(x => x !== o && x.cost > 0 && x.cost <= left + 0.005)) continue;
            // without per-account usage data, never cut a usage line to fit another account's remainder
            if (o.cost > left + 0.005 && account !== undefined && o.account === undefined) continue;
            const cost = round2(Math.min(o.cost, left));
            const [prefix, type] = o.key.split(':');
            const region = prefixToRegion.get(prefix);
            const where = region ? getFriendlyRegionName(region) : prefix;
            const acct = o.account || account;
            const listed = acct ? scannedAccounts.has(acct) : true;
            extraLines.push({
              id: `usage:${o.key}${multiAccount && acct ? `:${acct}` : ''}`,
              name: `${type} usage in ${where}${acct && multiAccount ? ` · account ${acct}` : ''} · ${listed ? 'no current instance found' : 'resources not listed'}`,
              region,
              cost,
              ...(acct ? { accountId: acct } : {}),
              formula: `Cost Explorer: ${svc.serviceName} usage type ${prefix}-BoxUsage:${type}${o.account ? ` in account ${o.account}` : ''} = $${o.cost.toFixed(2)}${cost < o.cost ? ` (capped at the unexplained $${cost.toFixed(2)})` : ''}`,
              summary: listed
                ? `A ${type} instance ran in ${where} during this period but no matching instance exists now (it was probably terminated). Assign this line to the department that used it.`
                : `A ${type} instance ran in ${where} in account ${acct}, whose resources are not listed. Link that account in Settings to see the machine, or assign this line to a department.`
            });
            o.cost = round2(o.cost - cost);
            left = round2(left - cost);
          }
          return round2(available - left);
        };

        const acctCost = accountsForService(svc.serviceName, total);
        if (acctCost.size > 0) {
          // keep each account's resources inside that account's real spend
          // work on usage (credits added back); credits are applied to the account's lines afterwards
          const credits = new Map<string, number>();
          for (const r of creditMatrix) if (r.service === svc.serviceName && acctCost.has(r.accountId)) credits.set(r.accountId, round2((credits.get(r.accountId) || 0) + r.amount));
          const avail = new Map(Array.from(acctCost.entries()).map(([a, v]) => [a, round2(v - (credits.get(a) || 0))]));
          accountCredits = credits;
          for (const [e, ex] of exactPart) avail.set(acctOf(e), round2((avail.get(acctOf(e)) || 0) - ex));
          // Exact tag totals whose resources were not identified (e.g. S3 bucket tags are not read):
          // taken first from accounts that have listed resources carrying that tag value, then from
          // accounts whose resources are not listed, then from the rest.
          const tagUsers = (key: string, value: string) => {
            const out = new Set<string>();
            const all = [...(inventory?.ec2Instances || []), ...(inventory?.rdsInstances || []), ...(inventory?.s3Buckets || [])] as { tags?: Record<string, string>; accountId?: string }[];
            for (const r of all) {
              const k = Object.keys(r.tags || {}).find(x => x.toLowerCase() === key.toLowerCase());
              if (k && String(r.tags![k]).toLowerCase() === value.toLowerCase()) out.add(acctOf(r));
            }
            return out;
          };
          for (const x of extraLines) {
            const [key, value] = Object.entries(x.tags || {})[0] || ['', ''];
            const users = key ? tagUsers(key, value) : new Set<string>();
            const rank = (a: string) => (users.has(a) ? 0 : scannedAccounts.has(a) ? 2 : 1);
            const order = Array.from(avail.keys()).sort((a, b) => rank(a) - rank(b) || (avail.get(b) || 0) - (avail.get(a) || 0));
            let left = x.cost;
            const usedFrom: string[] = [];
            for (const a of order) {
              if (Math.abs(left) < 0.005) break;
              const take = left > 0 ? Math.min(left, Math.max(0, avail.get(a) || 0)) : left;
              if (Math.abs(take) < 0.005) continue;
              avail.set(a, round2((avail.get(a) || 0) - take));
              left = round2(left - take);
              usedFrom.push(a);
            }
            if (Math.abs(left) >= 0.005) {
              avail.set(order[0], round2((avail.get(order[0]) || 0) - left));
              if (!usedFrom.includes(order[0])) usedFrom.push(order[0]);
            }
            if (usedFrom.length === 1) x.accountId = usedFrom[0];
          }
          const accounts = Array.from(avail.keys()).sort((a, b) => Number(scannedAccounts.has(a)) - Number(scannedAccounts.has(b)));
          for (const a of accounts) {
            const pool = avail.get(a) || 0;
            const used = shareOver(rest.filter(e => acctOf(e) === a), pool);
            attributed = round2(attributed + used);
            let rem = round2(pool - used);
            if (isEc2Compute && rem > 0.005) rem = round2(rem - takeOrphans(a, rem));
            if (isEc2Compute && rem > 0.005) rem = round2(rem - moveDataTransfer(a, rem));
            remainderLines.push({ account: a, amount: rem, attributed: used });
          }
          // credits / refunds / discounts of each account, applied to that account's lines of this service
          for (const [a, credit] of accountCredits) {
            if (Math.abs(credit) < 0.005) continue;
            const targets: { key: object; w: number }[] = [
              ...estimates.filter(e => acctOf(e) === a && (lineCost.get(e) || 0) > 0).map(e => ({ key: e as object, w: (lineCost.get(e) || 0) + (lineNet.get(e)?.amount || 0) })),
              ...extraLines.filter(x => x.accountId === a && x.cost > 0).map(x => ({ key: x as object, w: x.cost })),
              ...remainderLines.filter(r => r.account === a && r.amount > 0).map(r => ({ key: r as object, w: r.amount }))
            ];
            const wSum = targets.reduce((x, t) => x + t.w, 0);
            if (wSum <= 0) {
              const r = remainderLines.find(x => x.account === a);
              if (r) r.amount = round2(r.amount + credit);
              continue;
            }
            const parts = largestRemainder(credit, targets.map(t => t.w / wSum));
            targets.forEach((t, i) => creditOf.set(t.key, round2((creditOf.get(t.key) || 0) + parts[i])));
          }
          // resources of accounts with no Cost Explorer spend for this service get nothing
        } else {
          const pool = round2(total - taggedTotal);
          const used = shareOver(rest, pool);
          attributed = used;
          let rem = round2(pool - used);
          if (isEc2Compute && rem > 0.005) rem = round2(rem - takeOrphans(undefined, rem));
          if (isEc2Compute && rem > 0.005) rem = round2(rem - moveDataTransfer(connectedAccount, rem));
          remainderLines.push({ amount: rem, attributed: used });
        }

        for (const e of estimates) {
          const cost = lineCost.get(e) ?? 0;
          const net = lineNet.get(e);
          const match = this.matchResourceToDepartment(e.id, e.name, e.tags || {}, departmentsConfig);
          pushLine({
            id: e.id,
            name: e.name,
            service: svc.serviceName,
            cost,
            match,
            ...(isEc2Compute ? { category: 'compute' as CostCategory, label: 'Instance hours' } : {}),
            exact: allExact.get(e) === true,
            ...(/^ec2 - other$/i.test(svc.serviceName) ? { label: 'EBS volumes & snapshots' } : {}),
            extra: [
              ...(net && net.amount > 0
                ? [{ service: svc.serviceName, label: 'Data transfer', amount: net.amount, computeCost: 0, storageCost: 0, networkingCost: net.amount, otherCost: 0, basis: net.basis, exact: false }]
                : []),
              ...creditComponent(svc.serviceName, creditOf.get(e), acctOf(e))
            ],
            region: e.region,
            state: e.state,
            tags: e.tags,
            type: e.type,
            accountId: e.accountId,
            keepZero: true,
            formula: `${lineBasis.get(e) || 'No cost this period'} = $${round2(cost).toFixed(2)}`,
            summary:
              cost === 0
                ? `${e.type} ${e.name} had no ${svc.serviceName} charge attributed this period.`
                : `Share of ${svc.serviceName} for ${e.type} ${e.name}.${tagKey ? '' : ' Activate cost allocation tags for exact figures.'}`
          });
        }
        for (const x of extraLines) {
          const m = this.matchResourceToDepartment(x.id, x.name, x.tags || {}, departmentsConfig, false);
          pushLine({
            ...x,
            service: svc.serviceName,
            match: m.deptId === 'unallocated' ? unallocatedMatch : m,
            extra: creditComponent(svc.serviceName, creditOf.get(x), x.accountId),
            ...(x.id.startsWith('usage:') ? { category: 'compute' as CostCategory, label: 'Instance hours', exact: true } : { exact: true })
          });
        }
        for (const r of remainderLines) {
          if (Math.abs(r.amount) < 0.005 && Math.abs(creditOf.get(r) || 0) < 0.005) continue;
          const listed = r.account === undefined || scannedAccounts.has(r.account);
          const tagNote = taggedTotal ? ` − tagged $${taggedTotal.toFixed(2)}` : '';
          const lineId = listed
            ? `unattributed:${svc.serviceName}${multiAccount && r.account ? `:${r.account}` : ''}`
            : `account:${r.account}:${svc.serviceName}`;
          const m = listed ? unallocatedMatch : this.matchResourceToDepartment(lineId, `${svc.serviceName} account ${r.account}`, {}, departmentsConfig, false);
          pushLine({
            id: lineId,
            name: listed
              ? `${svc.serviceName}${multiAccount && r.account ? ` · account ${r.account}` : ''} · not attributed to a resource`
              : `${svc.serviceName} · account ${r.account} (resources not listed)`,
            service: svc.serviceName,
            cost: r.amount,
            match: m.deptId === 'unallocated' ? unallocatedMatch : m,
            ...(r.account ? { accountId: r.account } : {}),
            extra: creditComponent(svc.serviceName, creditOf.get(r), r.account),
            formula: r.account
              ? `Cost Explorer ${svc.serviceName} in account ${r.account} $${(acctCost.get(r.account) || 0).toFixed(2)}${tagNote ? ' − its tagged share' : ''} − resource estimates $${r.attributed.toFixed(2)} − other lines = $${r.amount.toFixed(2)}`
              : `Cost Explorer ${svc.serviceName} $${total.toFixed(2)}${tagNote} − resource estimates $${r.attributed.toFixed(2)}${extraLines.length ? ' − other lines' : ''} = $${r.amount.toFixed(2)}`,
            summary: listed
              ? `Part of the ${svc.serviceName} bill that could not be tied to a listed resource (for example deleted resources, snapshots, data transfer or credits).`
              : `Spend on ${svc.serviceName} in account ${r.account}. Its resources are not listed; link that account in Settings → Linked AWS accounts, or assign this line to a department.`
          });
        }
        continue;
      }

      // (b) exact tag-based allocation for services without a resource inventory
      if (tagRows.length > 0) {
        let tagged = 0;
        for (const r of tagRows) {
          tagged += r.amount;
          const tags = { [tagMatrix!.tagKey]: r.tagValue };
          const lineId = `tag:${tagMatrix!.tagKey}=${r.tagValue}:${svc.serviceName}`;
          const match = this.matchResourceToDepartment(lineId, r.tagValue, tags, departmentsConfig);
          pushLine({
            id: lineId,
            name: `${svc.serviceName} · ${tagMatrix!.tagKey}=${r.tagValue}`,
            service: svc.serviceName,
            cost: r.amount,
            match: match.deptId === 'unallocated' ? unallocatedMatch : match,
            formula: `Cost Explorer: ${svc.serviceName} where ${tagMatrix!.tagKey}=${r.tagValue} = $${round2(r.amount).toFixed(2)} (exact)`,
            summary: `Exact cost of ${svc.serviceName} for resources tagged ${tagMatrix!.tagKey}=${r.tagValue}.`,
            tags,
            accountId: singleAccountOf(svc.serviceName)
          });
        }
        const untagged = round2(total - tagged);
        if (Math.abs(untagged) >= 0.005) {
          if (sharedKind) sharedPool.push({ service: svc.serviceName, cost: untagged, kind: sharedKind });
          else {
            // untagged remainder keeps the whole-service id so saved assignments still apply
            const lineId = legacyServiceId(svc.serviceName) || `service:${svc.serviceName}`;
            const match = this.matchResourceToDepartment(lineId, svc.serviceName, {}, departmentsConfig);
            pushLine({
              id: lineId,
              name: `${svc.serviceName} · untagged`,
              service: svc.serviceName,
              cost: untagged,
              match: match.deptId === 'unallocated' ? unallocatedMatch : match,
              accountId: singleAccountOf(svc.serviceName),
              formula: `Cost Explorer: ${svc.serviceName} without a ${tagMatrix!.tagKey} tag = $${untagged.toFixed(2)} (exact)`,
              summary: `Spend on ${svc.serviceName} with no ${tagMatrix!.tagKey} tag. Tag these resources or assign this line to a department.`
            });
          }
        }
        continue;
      }

      if (sharedKind) {
        sharedPool.push({ service: svc.serviceName, cost: total, kind: sharedKind });
        continue;
      }

      // (c) whole service, matched by rules on the service name
      const lineId = legacyServiceId(svc.serviceName) || `service:${svc.serviceName}`;
      const match = this.matchResourceToDepartment(lineId, svc.serviceName, {}, departmentsConfig);
      pushLine({
        id: lineId,
        name: svc.serviceName,
        service: svc.serviceName,
        cost: total,
        match: match.deptId === 'unallocated' ? unallocatedMatch : match,
        accountId: singleAccountOf(svc.serviceName),
        formula: `Cost Explorer: ${svc.serviceName} = $${round2(total).toFixed(2)} (exact service total)`,
        summary: svc.description || `Total ${svc.serviceName} spend for the period.`
      });
    }

    // -------------------------------------------------------------------------------------------
    // v3.2.1: shared costs traced to individual lines (resources), then summed per department.
    //   * Tax: charged per AWS account at that account's own effective rate (tax / pre-tax spend),
    //     following the account each line belongs to. Accounts with no tax pass none on.
    //   * VPC public IPv4 (in-use addresses): traced to running instances that hold a public IP.
    //   * Everything else shared: proportional to each line's direct cost.
    // Every pool is split with largest-remainder rounding, so totals stay exact to the cent.
    // -------------------------------------------------------------------------------------------
    // Public IPv4 usage (in-use addresses) per region prefix, from the VPC usage types
    const inUseIpv4ByPrefix = new Map<string, number>();
    const hasVpcPool = sharedPool.some(p => /virtual private cloud/i.test(p.service));
    if (hasVpcPool && !authStatus.isDemoMode) {
      const vpc = await CostExplorerService.getServiceDetail('Amazon Virtual Private Cloud', month).catch(() => null);
      for (const ut of vpc?.usageTypes || []) {
        const m = ut.usageType.match(/^(?:([A-Z0-9]+)-)?PublicIPv4:InUseAddress$/i);
        if (m && ut.cost > 0) {
          const prefix = (m[1] || 'USE1').toUpperCase();
          inUseIpv4ByPrefix.set(prefix, round2((inUseIpv4ByPrefix.get(prefix) || 0) + ut.cost));
        }
      }
    }

    // One row per machine: an instance's EBS volumes join its row when both sit in the same department
    for (let i = resourceItems.length - 1; i >= 0; i--) {
      const ebs = resourceItems[i];
      const m = ebs.resourceId.match(/^(.+):ebs$/);
      if (!m) continue;
      const inst = resourceItems.find(r => r.resourceId === m[1]);
      if (!inst || inst.departmentId !== ebs.departmentId) continue;
      mergeInto(inst, ebs, runRate);
      resourceItems.splice(i, 1);
    }

    // Public IPv4 addresses (in-use) are a direct cost of the running instance holding them
    let publicIpv4Traced = 0;
    {
      const vpcPool = sharedPool.find(p => /virtual private cloud/i.test(p.service));
      const vpcTaggedValues = new Set(
        resourceItems.filter(l => l.serviceName === 'Amazon Virtual Private Cloud' && l.resourceId.startsWith('tag:')).map(l => Object.values(l.tags || {})[0]?.toLowerCase())
      );
      const tagKey = tagMatrix?.tagKey?.toLowerCase();
      if (vpcPool && vpcPool.cost > 0 && inUseIpv4ByPrefix.size > 0) {
        const periodStartMs = Date.parse(`${invoice.startDate}T00:00:00Z`);
        const periodEndMs = Math.min(Date.parse(`${invoice.endDate}T00:00:00Z`), Date.now());
        const lookup = new Map((inventory?.ec2Instances || []).map(i => [i.instanceId, i]));
        for (const [prefix, cost] of inUseIpv4ByPrefix) {
          const holders = resourceItems
            .map(l => ({ l, inst: lookup.get(l.resourceId) }))
            .filter(
              x =>
                x.inst &&
                x.inst.state === 'running' &&
                x.inst.publicIp &&
                (REGION_USAGE_PREFIX[x.inst.region] || '').toUpperCase() === prefix &&
                // instances whose IP is already inside an exact tagged VPC total are not charged twice
                !(tagKey && Object.entries(x.inst.tags || {}).some(([k, v]) => k.toLowerCase() === tagKey && vpcTaggedValues.has(String(v).toLowerCase())))
            );
          if (holders.length === 0) continue;
          const hours = holders.map(h => {
            const from = Math.max(periodStartMs, h.inst!.launchTime ? Date.parse(h.inst!.launchTime) : periodStartMs);
            return Math.max(0, (periodEndMs - from) / 3_600_000);
          });
          const amount = round2(Math.min(cost, round2(hours.reduce((a, h) => a + h * 0.005, 0)), vpcPool.cost));
          if (amount <= 0) continue;
          const hSum = hours.reduce((a, b) => a + b, 0);
          const parts = largestRemainder(amount, hours.map(h => (hSum > 0 ? h / hSum : 1 / hours.length)));
          holders.forEach((h, k) => {
            if (parts[k] <= 0) return;
            addComponent(h.l, {
              service: vpcPool.service,
              label: 'Public IPv4 address',
              amount: parts[k],
              computeCost: 0,
              storageCost: 0,
              networkingCost: parts[k],
              otherCost: 0,
              basis: `${hours[k].toFixed(0)} h x 0.005 USD/hour (${prefix} in-use public IPv4, Cost Explorer $${cost.toFixed(2)})`,
              exact: true
            }, runRate);
          });
          vpcPool.cost = round2(vpcPool.cost - amount);
          publicIpv4Traced = round2(publicIpv4Traced + amount);
        }
      }
    }

    // Exact tagged VPC totals (e.g. VPC where Owner=DU1) are the public IPv4 addresses of the running
    // instances carrying that tag: share them over those instances so each machine shows its own IP
    if (tagMatrix) {
      const key = tagMatrix.tagKey.toLowerCase();
      const lookup = new Map((inventory?.ec2Instances || []).map(i => [i.instanceId, i]));
      const pStart = Date.parse(`${invoice.startDate}T00:00:00Z`);
      const pEnd = Math.min(Date.parse(`${invoice.endDate}T00:00:00Z`), Date.now());
      for (let i = resourceItems.length - 1; i >= 0; i--) {
        const vl = resourceItems[i];
        if (vl.serviceName !== 'Amazon Virtual Private Cloud' || !vl.resourceId.startsWith('tag:') || vl.totalCost <= 0) continue;
        const value = String(Object.values(vl.tags || {})[0] || '').toLowerCase();
        const holders = resourceItems.filter(l => {
          const inst = lookup.get(l.resourceId);
          return inst && inst.state === 'running' && inst.publicIp && Object.entries(inst.tags || {}).some(([k, v]) => k.toLowerCase() === key && String(v).toLowerCase() === value);
        });
        if (holders.length === 0) continue;
        const hours = holders.map(h => {
          const inst = lookup.get(h.resourceId)!;
          const from = Math.max(pStart, inst.launchTime ? Date.parse(inst.launchTime) : pStart);
          return Math.max(1, (pEnd - from) / 3_600_000);
        });
        const hSum = hours.reduce((a, b) => a + b, 0);
        const parts = largestRemainder(vl.totalCost, hours.map(h => h / hSum));
        holders.forEach((h, k) =>
          addComponent(h, {
            service: 'Amazon Virtual Private Cloud',
            label: 'Public IPv4 address',
            amount: parts[k],
            computeCost: 0,
            storageCost: 0,
            networkingCost: parts[k],
            otherCost: 0,
            basis: `Share of the exact ${tagMatrix.tagKey}=${Object.values(vl.tags || {})[0]} VPC total $${vl.totalCost.toFixed(2)} by hours running with a public IP`,
            exact: holders.length === 1
          }, runRate)
        );
        publicIpv4Traced = round2(publicIpv4Traced + vl.totalCost);
        resourceItems.splice(i, 1);
      }
    }

    const lines = resourceItems;
    const weightsAll = lines.map(l => Math.max(0, l.totalCost));
    const weightSum = weightsAll.reduce((a, b) => a + b, 0);
    const proportionalBasis = 'Proportional to each resource\'s direct spend';
    type Share = { pool: string; kind: 'network' | 'platform' | 'tax'; amount: number; basis: string };
    const shares: Share[][] = lines.map(() => []);
    const addShares = (pool: string, kind: Share['kind'], vec: number[], basis: string | ((i: number) => string)) => {
      vec.forEach((v, i) => {
        if (Math.abs(v) >= 0.005) shares[i].push({ pool, kind, amount: round2(v), basis: typeof basis === 'string' ? basis : basis(i) });
      });
    };
    const proportional = (amount: number, mask?: (i: number) => boolean): number[] | null => {
      const w = weightsAll.map((x, i) => (mask && !mask(i) ? 0 : x));
      const total = w.reduce((a, b) => a + b, 0);
      if (total <= 0) return null;
      return largestRemainder(amount, w.map(x => x / total));
    };
    let unallocatedShared = 0;

    // Per-account tax rates from Cost Explorer (LINKED_ACCOUNT x SERVICE)
    const taxRate = new Map<string, number>();
    {
      const pre = new Map<string, number>();
      const tax = new Map<string, number>();
      for (const r of acctMatrix) {
        const m = r.service === 'Tax' ? tax : pre;
        m.set(r.accountId, (m.get(r.accountId) || 0) + r.amount);
      }
      for (const [a, p] of pre) taxRate.set(a, p > 0 ? (tax.get(a) || 0) / p : 0);
    }
    const serviceAccountCost = (service: string) => acctMatrix.filter(r => r.service === service);

    // Pools (shared services) -> allocation vectors over lines
    const poolVectors: { pool: { service: string; cost: number; kind: 'network' | 'platform' }; vec: number[]; traced: number }[] = [];
    for (const pool of sharedPool) {
      if (pool.service === 'Tax') continue; // handled below, account by account
      if (Math.abs(pool.cost) < 0.005) continue; // e.g. VPC fully charged to instances as public IPv4
      const remaining = round2(pool.cost);
      const vec = lines.map(() => 0);
      const traced = 0;
      if (Math.abs(remaining) >= 0.005) {
        const prop = proportional(remaining);
        if (prop) prop.forEach((v, i) => (vec[i] = round2(vec[i] + v)));
        else unallocatedShared = round2(unallocatedShared + remaining);
      }
      poolVectors.push({ pool, vec, traced });
      addShares(pool.service, pool.kind, vec, proportionalBasis);
    }

    // Tax: per service, charged to the lines (and shared pools) that carry that service's cost,
    // at the rate of the account they belong to.
    const taxPool = sharedPool.filter(p => p.service === 'Tax').reduce((a, p) => a + p.cost, 0);
    const taxVec = lines.map(() => 0);
    const taxOwnVec = lines.map(() => 0);
    let taxTraced = 0;
    if (Math.abs(taxPool) >= 0.005) {
      if (taxRate.size > 0) {
        const services = Array.from(new Set(acctMatrix.filter(r => r.service !== 'Tax').map(r => r.service)));
        for (const service of services) {
          const T = round2(serviceAccountCost(service).reduce((a, r) => a + (taxRate.get(r.accountId) || 0) * r.amount, 0));
          if (Math.abs(T) < 0.005) continue;
          // carriers: direct lines of this service, plus allocations of this service's shared pool
          const carriers: { i: number; amount: number; account?: string; own: boolean }[] = [];
          lines.forEach((l, i) => {
            const amt = round2((l.components || []).filter(c => c.service === service).reduce((a, c) => a + c.amount, 0));
            if (amt > 0) carriers.push({ i, amount: amt, account: l.accountId, own: true });
          });
          for (const pv of poolVectors) if (pv.pool.service === service) pv.vec.forEach((v, i) => v > 0 && carriers.push({ i, amount: v, own: false }));
          if (carriers.length === 0) continue;
          const known = carriers.filter(c => c.account && taxRate.has(c.account));
          const unknown = carriers.filter(c => !(c.account && taxRate.has(c.account)));
          let rest = T;
          for (const c of known) {
            const v = round2(Math.min(rest, (taxRate.get(c.account!) || 0) * c.amount));
            if (v > 0) {
              taxVec[c.i] = round2(taxVec[c.i] + v);
              taxOwnVec[c.i] = round2(taxOwnVec[c.i] + v);
              rest = round2(rest - v);
            }
          }
          const target = unknown.length ? unknown : carriers;
          if (rest > 0.004) {
            const tot = target.reduce((a, c) => a + c.amount, 0);
            const parts = largestRemainder(rest, target.map(c => c.amount / tot));
            target.forEach((c, k) => {
              taxVec[c.i] = round2(taxVec[c.i] + parts[k]);
              if (c.own) taxOwnVec[c.i] = round2(taxOwnVec[c.i] + parts[k]);
            });
          }
          taxTraced = round2(taxTraced + T);
        }
      }
      // anything not traced (rounding, or no per-account data) is shared by direct spend
      const leftover = round2(taxPool - taxVec.reduce((a, b) => a + b, 0));
      if (Math.abs(leftover) >= 0.005) {
        const prop = proportional(leftover);
        if (prop) prop.forEach((v, i) => (taxVec[i] = round2(taxVec[i] + v)));
        else unallocatedShared = round2(unallocatedShared + leftover);
      }
      const pct = (i: number) => {
        const r = taxRate.get(lines[i].accountId || '');
        return r !== undefined ? ` (${(r * 100).toFixed(1)}% in account ${lines[i].accountId})` : '';
      };
      if (taxTraced > 0) {
        addShares('Tax', 'tax', taxOwnVec, i => `Tax on this resource's own spend${pct(i)}`);
        addShares('Tax on shared services', 'tax', taxVec.map((v, i) => round2(v - taxOwnVec[i])), 'Tax on the shared services this resource carries');
      } else {
        addShares('Tax', 'tax', taxVec, proportionalBasis);
      }
    }

    // Per-line totals
    lines.forEach((l, i) => {
      const sum = (k: Share['kind']) => round2(shares[i].filter(s => s.kind === k).reduce((a, s) => a + s.amount, 0));
      const net = sum('network');
      const plat = sum('platform');
      const tax = sum('tax');
      Object.assign(l, {
        allocatedSharedNetwork: net,
        allocatedSharedPlatform: plat,
        allocatedTax: tax,
        fullyLoadedCost: round2(l.totalCost + net + plat + tax),
        sharedBreakdown: shares[i]
      });
    });

    // Group lines by department
    const byDept = new Map<string, ResourceCostItemTCO[]>();
    for (const d of activeDepartmentsConfig) byDept.set(d.id, []);
    byDept.set('unallocated', []);
    for (const item of lines) (byDept.get(item.departmentId) || byDept.get('unallocated')!).push(item);
    const deptOfLine = lines.map(l => (byDept.has(l.departmentId) ? l.departmentId : 'unallocated'));
    const deptMeta = (id: string) =>
      id === 'unallocated'
        ? { id, name: 'Unallocated / Review', color: 'rose' }
        : (() => {
            const d = activeDepartmentsConfig.find(x => x.id === id)!;
            return { id: d.id, name: d.name, color: d.color };
          })();
    const allocationsFor = (vec: number[], poolCost: number, basis: string) => {
      const m = new Map<string, number>();
      vec.forEach((v, i) => m.set(deptOfLine[i], round2((m.get(deptOfLine[i]) || 0) + v)));
      return Array.from(m.entries())
        .filter(([, v]) => Math.abs(v) >= 0.005)
        .map(([id, v]) => {
          const d = deptMeta(id);
          return {
            departmentId: d.id,
            departmentName: d.name,
            departmentColor: d.color,
            allocatedCost: v,
            allocatedPercentage: poolCost !== 0 ? round2((v / poolCost) * 100) : 0,
            allocationBasis: basis
          };
        });
    };

    const networkTraceItems: SharedNetworkTraceItem[] = [];
    const sharedPlatformServices: SharedPlatformServiceItem[] = [];
    const deptNetwork = new Map<string, { total: number; items: { networkCategory: string; cost: number; percentage: number; basis: string }[] }>();
    const deptPlatform = new Map<string, { total: number; items: { serviceName: string; cost: number; percentage: number; basis: string }[] }>();
    for (const id of [...activeDepartmentsConfig.map(d => d.id), 'unallocated']) {
      deptNetwork.set(id, { total: 0, items: [] });
      deptPlatform.set(id, { total: 0, items: [] });
    }
    const pushPlatform = (service: string, cost: number, vec: number[], basis: string) => {
      const exp = explainService(service);
      const allocations = allocationsFor(vec, cost, basis);
      sharedPlatformServices.push({
        serviceName: service,
        category: exp.category,
        cost: round2(cost),
        percentage: invoice.totalInvoiceAmount !== 0 ? round2((cost / invoice.totalInvoiceAmount) * 100) : 0,
        explanation: exp.shortSummary,
        nonTechnicalGuide: exp.detailedExplanation,
        departmentAllocations: allocations
      });
      for (const a of allocations) {
        const e = deptPlatform.get(a.departmentId)!;
        e.total = round2(e.total + a.allocatedCost);
        e.items.push({ serviceName: service, cost: a.allocatedCost, percentage: a.allocatedPercentage, basis });
      }
    };
    for (const pv of poolVectors) {
      const basis = pv.traced > 0 ? `Public IPv4 $${pv.traced.toFixed(2)} traced to the instances holding the addresses; the rest ${proportionalBasis.toLowerCase()}` : proportionalBasis;
      if (pv.pool.kind === 'network') {
        const allocations = allocationsFor(pv.vec, pv.pool.cost, basis);
        networkTraceItems.push({
          id: `net-${pv.pool.service.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`,
          resourceName: pv.pool.service,
          networkCategory: networkCategoryFor(pv.pool.service),
          costDriver: `Cost Explorer: ${pv.pool.service} = $${round2(pv.pool.cost).toFixed(2)}${pv.traced > 0 ? ` (public IPv4 traced: $${pv.traced.toFixed(2)})` : ''}`,
          region: 'multiple',
          regionName: 'All regions',
          totalCost: round2(pv.pool.cost),
          departmentAllocations: allocations,
          recommendation: networkRecommendationFor(pv.pool.service)
        });
        for (const a of allocations) {
          const e = deptNetwork.get(a.departmentId)!;
          e.total = round2(e.total + a.allocatedCost);
          e.items.push({ networkCategory: networkCategoryFor(pv.pool.service), cost: a.allocatedCost, percentage: a.allocatedPercentage, basis });
        }
      } else {
        pushPlatform(pv.pool.service, pv.pool.cost, pv.vec, basis);
      }
    }
    if (Math.abs(taxPool) >= 0.005) {
      pushPlatform('Tax', taxPool, taxVec, taxTraced > 0 ? 'Charged per AWS account at that account\'s tax rate, following each resource\'s account' : proportionalBasis);
    }

    const totalOfficialBill = round2(invoice.totalInvoiceAmount);

    const departmentSummaries: DepartmentCostSummary[] = activeDepartmentsConfig.map(d => {
      const resList = (byDept.get(d.id) || []).sort((a, b) => b.totalCost - a.totalCost);
      const sum = (f: (r: ResourceCostItemTCO) => number) => round2(resList.reduce((a, r) => a + f(r), 0));
      const directCost = sum(r => r.totalCost);
      const net = deptNetwork.get(d.id)!;
      const plat = deptPlatform.get(d.id)!;
      const totalCost = round2(directCost + net.total);
      const fullyLoaded = round2(totalCost + plat.total);
      const budget = d.budget;
      const projectedMonthEnd = runRate(fullyLoaded);
      let budgetStatus: 'on_track' | 'approaching_limit' | 'exceeded' | undefined;
      if (budget && budget > 0) {
        budgetStatus =
          fullyLoaded >= budget ? 'exceeded' : fullyLoaded >= budget * 0.8 || projectedMonthEnd >= budget ? 'approaching_limit' : 'on_track';
      }
      return {
        departmentId: d.id,
        departmentName: d.name,
        color: d.color,
        description: d.description,
        budget,
        budgetUsedPercent: budget && budget > 0 ? round2((fullyLoaded / budget) * 100) : undefined,
        projectedMonthEnd,
        budgetStatus,
        totalCost,
        directCost,
        allocatedSharedNetworkCost: net.total,
        fullyLoadedTotalCost: totalCost,
        percentageOfBill: totalOfficialBill !== 0 ? round2((fullyLoaded / totalOfficialBill) * 100) : 0,
        computeCost: sum(r => r.computeCost),
        storageCost: sum(r => r.storageCost),
        networkingCost: sum(r => r.networkingCost),
        otherCost: sum(r => r.otherCost),
        resourceCount: resList.length,
        resources: resList,
        sharedNetworkAllocations: net.items,
        allocatedSharedPlatformCost: plat.total,
        fullyLoadedWithPlatformCost: fullyLoaded,
        sharedPlatformAllocations: plat.items
      };
    });

    // Shared costs that could not be split (no department has direct spend) stay visible as unallocated
    const unallocatedList = (byDept.get('unallocated') || []).sort((a, b) => b.totalCost - a.totalCost);
    if (Math.abs(unallocatedShared) >= 0.005) {
      unallocatedList.push({
        resourceId: 'shared-unsplit',
        resourceName: 'Shared services (no department has direct spend to split by)',
        resourceType: 'Shared',
        departmentId: 'unallocated',
        departmentName: 'Unallocated / Review',
        departmentColor: 'rose',
        departmentSource: 'unallocated',
        region: 'multiple',
        regionName: 'All regions',
        computeCost: 0,
        storageCost: 0,
        networkingCost: 0,
        otherCost: unallocatedShared,
        totalCost: unallocatedShared,
        monthlyRunRate: runRate(unallocatedShared),
        costFormula: `Shared services total $${unallocatedShared.toFixed(2)} with no allocation basis`,
        nonTechnicalSummary: 'Assign at least one resource to a department so shared costs can be split.'
      });
    }

    const unallocatedTotal = round2(unallocatedList.reduce((a, r) => a + r.totalCost, 0));
    const unallocatedSharedNetworkCost = deptNetwork.get('unallocated')!.total;
    const unallocatedSharedPlatformCost = deptPlatform.get('unallocated')!.total;
    const totalSharedNetworkCost = round2(networkTraceItems.reduce((a, n) => a + n.totalCost, 0));
    const totalSharedPlatform = round2(sharedPlatformServices.reduce((a, s) => a + s.cost, 0));
    const totalDirectCost = round2(departmentSummaries.reduce((a, d) => a + (d.directCost || 0), 0) + unallocatedTotal);
    const totalDepartmentAllocated = round2(departmentSummaries.reduce((a, d) => a + d.totalCost, 0) + unallocatedTotal + unallocatedSharedNetworkCost);
    const totalFullyLoadedAllocated = round2(totalDepartmentAllocated + totalSharedPlatform);

    // Only cent rounding (or a services-vs-record-type difference reported by AWS) can remain here.
    const balancingAdjustment = round2(totalOfficialBill - (totalDirectCost + totalSharedNetworkCost + totalSharedPlatform));
    const reconciliationVariance = Math.abs(balancingAdjustment);

    return {
      billingPeriod: invoice.billingPeriod || month || 'Current Billing Period',
      totalOfficialBill,
      totalDepartmentAllocated,
      totalDirectCost,
      totalSharedNetworkCost,
      totalSharedPlatform,
      totalFullyLoadedAllocated,
      taxesAndCredits: round2((invoice.costExplorer?.tax || 0) + (invoice.costExplorer?.credits || 0) + (invoice.costExplorer?.refunds || 0) + (invoice.costExplorer?.discounts || 0)),
      reconciliationVariance,
      isReconciled: reconciliationVariance < 0.05,
      balancingAdjustment,
      isDemoMode: authStatus.isDemoMode,
      dataSource: authStatus.isDemoMode ? 'demo' : 'aws-cost-explorer',
      allocationMethod,
      allocationTagKey: tagMatrix?.tagKey,
      taxAmount: round2(invoice.costExplorer?.tax ?? invoice.taxAmount),
      creditsAmount: round2((invoice.costExplorer?.credits || 0) + (invoice.costExplorer?.refunds || 0) + (invoice.costExplorer?.discounts || 0)),
      departments: departmentSummaries,
      unallocatedResources: unallocatedList,
      unallocatedSharedNetworkCost,
      unallocatedSharedPlatformCost,
      unallocatedFullyLoadedCost: round2(unallocatedTotal + unallocatedSharedNetworkCost + unallocatedSharedPlatformCost),
      sharedTracing: {
        taxTracedByAccount: taxTraced > 0,
        accountTaxRates: Array.from(taxRate.entries()).map(([accountId, rate]) => ({ accountId, rate: Math.round(rate * 10000) / 10000 })),
        publicIpv4Traced,
        exactByTags: exactTaggedTotal,
        tagKeysUsed: tagMatrices.map(m => m.tagKey),
        scannedAccounts: inventory?.scannedAccounts || (authStatus.accountId ? [authStatus.accountId] : []),
        accountsWithoutInventory: Array.from(new Set(acctMatrix.map(r => r.accountId))).filter(a => !(inventory?.scannedAccounts || [authStatus.accountId]).includes(a)),
        ...(inventory?.scanErrors?.length ? { scanErrors: inventory.scanErrors } : {})
      },
      sharedPlatformServices,
      sharedNetworkTraceability: networkTraceItems,
      availableDepartments: activeDepartmentsConfig
    };
  }
}

// ---------------------------------------------------------------------------------------------
// v3.2 allocation helpers (pure functions)
// ---------------------------------------------------------------------------------------------

function recomputeCategories(l: ResourceCostItemTCO, runRate: (c: number) => number) {
  const comps = l.components || [];
  const sum = (k: 'computeCost' | 'storageCost' | 'networkingCost' | 'otherCost') => round2(comps.reduce((a, c) => a + c[k], 0));
  l.computeCost = sum('computeCost');
  l.storageCost = sum('storageCost');
  l.networkingCost = sum('networkingCost');
  l.otherCost = sum('otherCost');
  l.totalCost = round2(comps.reduce((a, c) => a + c.amount, 0));
  l.monthlyRunRate = runRate(l.totalCost);
}

/** Adds a direct-cost part to a line (e.g. the public IPv4 address of an instance). */
function addComponent(l: ResourceCostItemTCO, c: ResourceCostComponent, runRate: (c: number) => number) {
  l.components = [...(l.components || []), c];
  l.costFormula = `${l.costFormula} + ${c.label} $${c.amount.toFixed(2)}`;
  recomputeCategories(l, runRate);
}

/** Folds `from` (e.g. an instance's EBS line) into `into` (the instance line). */
function mergeInto(into: ResourceCostItemTCO, from: ResourceCostItemTCO, runRate: (c: number) => number) {
  into.components = [...(into.components || []), ...(from.components || [])];
  into.costFormula = `${into.costFormula} + ${from.costFormula}`;
  recomputeCategories(into, runRate);
}

export type CostCategory = 'compute' | 'storage' | 'networking' | 'other';

/** Classifies a Cost Explorer usage type (e.g. "APS3-DataTransfer-Out-Bytes") into a cost category. */
export function classifyUsageType(usageType: string, service = ''): CostCategory {
  const u = usageType || '';
  if (/DataTransfer|-Bytes\b|Bytes$|PublicIPv4|NatGateway|LoadBalancer|LCUUsage|Bandwidth|CloudFront|VpcEndpoint|DNS-Queries|HostedZone|DataProcessing-Bytes|TransitGateway/i.test(u)) return 'networking';
  if (/TimedStorage|EBS:|VolumeUsage|SnapshotUsage|Snapshot|Storage|Requests-|EarlyDelete|TagStorage|CopyObject|MultipartUpload|CopyPart|Retrieval|Backup/i.test(u)) return 'storage';
  if (/BoxUsage|InstanceUsage|SpotUsage|HeavyUsage|DedicatedUsage|Bundle:|Lambda|Fargate|vCPU|Duration|Tokens|tokens|TokenCount|-Units$|GB-Second|Request/i.test(u)) return 'compute';
  if (/simple storage service|glacier/i.test(service)) return 'storage';
  return 'other';
}

function componentLabel(service: string): string {
  if (/elastic compute cloud - compute/i.test(service)) return 'Instance hours';
  if (/^ec2 - other$/i.test(service)) return 'EBS volumes & snapshots';
  if (/simple storage service/i.test(service)) return 'S3 storage, requests & transfer';
  if (/relational database/i.test(service)) return 'Database';
  return service;
}

type MatchResult = { deptId: string; deptName: string; deptColor: string; source: 'tag' | 'rule' | 'heuristic' | 'manual' | 'unallocated' };

const NETWORK_SERVICE_PATTERNS = [/virtual private cloud/i, /route ?53/i, /data transfer/i, /cloudfront/i, /transit gateway/i, /direct connect/i, /global accelerator/i, /elastic load balancing/i];
const PLATFORM_SERVICE_PATTERNS = [/^tax$/i, /support/i, /cost explorer/i, /cloudtrail/i, /aws config/i, /guardduty/i, /security hub/i, /key management/i, /cloudwatch/i, /systems manager/i, /aws backup/i, /inspector/i, /organizations/i, /budgets/i];

/**
 * v3.0 used fixed ids for whole-service lines. Reusing them keeps manual assignments that users
 * already saved in data/department-config.json working after the upgrade.
 */
export function legacyServiceId(serviceName: string): string | null {
  if (/amplify/i.test(serviceName)) return 'aws-amplify-web-hosting';
  if (/lightsail/i.test(serviceName)) return 'amazon-lightsail-vps';
  if (/relational database/i.test(serviceName)) return 'rds-prod-primary-postgresql';
  if (/bedrock|claude|titan/i.test(serviceName)) return 'bedrock-' + serviceName.toLowerCase().replace(/[^a-z0-9]/g, '-');
  return null;
}

export function sharedKindFor(serviceName: string): 'platform' | 'network' | null {
  if (PLATFORM_SERVICE_PATTERNS.some(p => p.test(serviceName))) return 'platform';
  if (NETWORK_SERVICE_PATTERNS.some(p => p.test(serviceName))) return 'network';
  return null;
}

function networkCategoryFor(serviceName: string): string {
  if (/route ?53/i.test(serviceName)) return 'DNS (Route 53)';
  if (/cloudfront/i.test(serviceName)) return 'CloudFront CDN';
  if (/transit gateway|direct connect/i.test(serviceName)) return 'Transit Gateway / VPN';
  if (/data transfer/i.test(serviceName)) return 'Internet Egress';
  return 'VPC Networking';
}

function networkRecommendationFor(serviceName: string): string {
  if (/virtual private cloud/i.test(serviceName)) return 'Review NAT Gateways and public IPv4 addresses; use VPC endpoints for S3/DynamoDB traffic.';
  if (/route ?53/i.test(serviceName)) return 'Remove unused hosted zones and health checks.';
  if (/data transfer/i.test(serviceName)) return 'Keep chatty services in the same Availability Zone and cache downloads with CloudFront.';
  return 'Tag network resources so their cost can be assigned directly.';
}

function resourceTypeFor(serviceName: string): string {
  if (/elastic compute cloud - compute/i.test(serviceName)) return 'EC2';
  if (/simple storage service/i.test(serviceName)) return 'S3';
  if (/relational database/i.test(serviceName)) return 'RDS';
  if (/bedrock|claude|titan/i.test(serviceName)) return 'Bedrock';
  if (/amplify/i.test(serviceName)) return 'Amplify';
  if (/lightsail/i.test(serviceName)) return 'Lightsail';
  return 'Service';
}

/** Puts a line's whole cost into one bucket based on the service category (no invented splits). */
function splitByCategory(serviceName: string, cost: number) {
  // EC2 - Other is almost entirely EBS volumes and snapshots
  const cat = /^ec2 - other$/i.test(serviceName) ? 'Storage' : explainService(serviceName).category;
  return {
    computeCost: cat === 'Compute' || cat === 'AI & ML' ? cost : 0,
    storageCost: cat === 'Storage' ? cost : 0,
    networkingCost: cat === 'Networking' ? cost : 0,
    otherCost: cat === 'Compute' || cat === 'AI & ML' || cat === 'Storage' || cat === 'Networking' ? 0 : cost
  };
}

/** Splits `amount` by weights so the parts add up to `amount` exactly (to the cent). */
export function largestRemainder(amount: number, weights: number[]): number[] {
  const cents = Math.round(amount * 100);
  const raw = weights.map(w => cents * w);
  const floored = raw.map(v => Math.floor(v));
  let rest = cents - floored.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < order.length && rest > 0; k++, rest--) floored[order[k].i] += 1;
  return floored.map(c => c / 100);
}

function monthProgress(startDate: string, endDate: string, isCurrentMonth: boolean) {
  const start = Date.parse(startDate);
  const monthStart = new Date(start);
  const daysInMonth = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)).getUTCDate();
  const daysElapsed = isCurrentMonth ? Math.max(1, Math.round((Date.parse(endDate) - start) / 86_400_000)) : daysInMonth;
  return { daysElapsed: Math.min(daysElapsed, daysInMonth), daysInMonth, isCurrentMonth };
}

interface ResourceEstimate {
  /** the tagged AWS items behind this line (an instance, its volumes, a bucket) with a cost weight */
  items?: { id: string; tags?: Record<string, string>; weight: number }[];
  accountId?: string;
  publicIp?: boolean;
  launchTime?: string;
  id: string;
  name: string;
  type: string;
  cost: number;
  basis: string;
  region?: string;
  state?: string;
  tags?: Record<string, string>;
}

function weightsForItems(items: { weight: number }[]): number[] {
  const w = items.map(i => Math.max(0, i.weight));
  const sum = w.reduce((a, b) => a + b, 0);
  return sum > 0 ? w.map(x => x / sum) : items.map(() => 1 / items.length);
}

function weightsFor(members: ResourceEstimate[]): number[] {
  const w = members.map(e => Math.max(0, e.cost));
  const sum = w.reduce((a, b) => a + b, 0);
  return sum > 0 ? w.map(x => x / sum) : members.map(() => 1 / members.length);
}

function inventoryEstimatesFor(serviceName: string, inv: ResourceInventorySummary): ResourceEstimate[] {
  if (/elastic compute cloud - compute/i.test(serviceName)) {
    return (inv.ec2Instances || []).map(i => ({
      id: i.instanceId,
      accountId: i.accountId,
      publicIp: !!i.publicIp,
      launchTime: i.launchTime,
      name: i.name || i.instanceId,
      type: 'EC2',
      cost: Number(i.computeCost ?? 0),
      basis: `${i.instanceType} ${i.state} instance-hours`,
      region: i.region,
      state: i.state,
      tags: i.tags,
      items: [{ id: i.instanceId, tags: i.tags, weight: Math.max(0, Number(i.computeCost ?? 0)) }]
    }));
  }
  if (/^ec2 - other$/i.test(serviceName)) {
    const vols = inv.ebsVolumes || [];
    const volPrice = (t: string) => ({ gp3: 0.08, gp2: 0.1, io1: 0.125, io2: 0.125, st1: 0.045, sc1: 0.015, standard: 0.05 } as Record<string, number>)[t] ?? 0.08;
    const haveVolumes = vols.length > 0;
    const out: ResourceEstimate[] = (inv.ec2Instances || []).map(i => {
      const mine = vols.filter(v => v.attachedInstanceId === i.instanceId);
      const volCost = mine.reduce((a, v) => a + v.sizeGb * volPrice(v.volumeType), 0);
      return {
        id: `${i.instanceId}:ebs`,
        accountId: i.accountId,
        name: `${i.name || i.instanceId} · EBS volumes`,
        type: 'EC2',
        cost: haveVolumes ? volCost : Number(i.storageAndIpCost ?? 0),
        basis: haveVolumes
          ? mine.length
            ? `${mine.map(v => `${v.volumeId} ${v.sizeGb} GB ${v.volumeType}`).join(', ')} (share by size x volume-type price)`
            : 'no EBS volume attached'
          : `EBS volume share for ${i.instanceType} (sized by instance type)`,
        region: i.region,
        state: i.state,
        tags: i.tags,
        items: [
          { id: i.instanceId, tags: i.tags, weight: 0 },
          ...mine.map(v => ({ id: v.volumeId, tags: v.tags, weight: v.sizeGb * volPrice(v.volumeType) }))
        ]
      };
    });
    // volumes not attached to any listed instance are resources of their own
    const listed = new Set((inv.ec2Instances || []).map(i => i.instanceId));
    for (const v of vols.filter(x => !x.attachedInstanceId || !listed.has(x.attachedInstanceId))) {
      out.push({
        id: v.volumeId,
        accountId: v.accountId,
        name: `${v.tags?.Name || v.volumeId} · EBS volume (${v.sizeGb} GB ${v.volumeType}, ${v.attachedInstanceId ? 'attached to an unlisted instance' : 'not attached'})`,
        type: 'EBS',
        cost: v.sizeGb * volPrice(v.volumeType),
        basis: `${v.sizeGb} GB ${v.volumeType} (share by size x volume-type price)`,
        region: v.region,
        state: v.state,
        tags: v.tags,
        items: [{ id: v.volumeId, tags: v.tags, weight: v.sizeGb * volPrice(v.volumeType) }]
      });
    }
    return out;
  }
  if (/relational database/i.test(serviceName)) {
    return (inv.rdsInstances || []).map(r => ({
      id: r.dbInstanceIdentifier,
      accountId: r.accountId,
      name: r.dbInstanceIdentifier,
      type: 'RDS',
      cost: Number(r.currentMonthCost ?? 0),
      basis: (r as any).costBreakdown || `${(r as any).dbInstanceClass || 'instance'} hours x on-demand rate`,
      region: (r as any).region,
      state: (r as any).status,
      tags: (r as any).tags,
      items: [{ id: r.dbInstanceIdentifier, tags: (r as any).tags, weight: Math.max(0, Number(r.currentMonthCost ?? 0)) }]
    }));
  }
  if (/simple storage service/i.test(serviceName)) {
    return (inv.s3Buckets || []).map(b => ({
      id: b.name,
      accountId: b.accountId,
      name: b.name,
      type: 'S3',
      cost: Number(b.currentMonthCost ?? 0),
      basis: b.sizeBytesByStorageType ? `${b.costBreakdown || 'stored data'}, share by size x storage-class price` : `bucket name profile weighting (~${b.estimatedSizeGb ?? '?'} GB est.)`,
      region: b.region,
      tags: b.tags,
      items: [{ id: b.name, tags: b.tags, weight: Math.max(0, Number(b.currentMonthCost ?? 0)) }]
    }));
  }
  return [];
}
