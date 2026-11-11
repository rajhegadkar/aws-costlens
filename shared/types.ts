export type AWSMetricType = 'UnblendedCost' | 'AmortizedCost' | 'NetUnblendedCost' | 'NetAmortizedCost' | 'BlendedCost' | 'UsageQuantity';

export type DateRangePreset =
  | 'today'
  | 'yesterday'
  | 'last7days'
  | 'last30days'
  | 'thisMonth'
  | 'lastMonth'
  | 'thisYear'
  | 'custom';

export interface DateRange {
  start: string; // YYYY-MM-DD
  end: string;   // YYYY-MM-DD
}

export interface AuthStatus {
  isAuthenticated: boolean;
  accountId?: string;
  arn?: string;
  region: string;
  profile?: string;
  readOnlyMode: true; // Hardcoded true
  isDemoMode: boolean;
  permissions: {
    costExplorer: 'accessible' | 'denied' | 'untested';
    sts: 'accessible' | 'denied' | 'untested';
    ec2Read: 'accessible' | 'denied' | 'untested';
    rdsRead: 'accessible' | 'denied' | 'untested';
    s3Read: 'accessible' | 'denied' | 'untested';
  };
  availableProfiles: string[];
  message?: string;
  /** v3.1: where the AWS credentials come from */
  credentialSource?: 'app-access-key' | 'profile' | 'environment-keys' | 'default-chain';
  /** v3.1: masked key id when an access key entered in the app is in use (e.g. AKIA…WXYZ) */
  accessKeyIdMasked?: string;
}

/** v3.1: summary of an access key entered in the app. The secret is never sent to the browser. */
export interface AppCredentialSummary {
  configured: boolean;
  accessKeyIdMasked?: string;
  keyType?: 'long-term (AKIA)' | 'temporary (ASIA)';
  remembered: boolean;
  region?: string;
  accountId?: string;
  arn?: string;
  savedAt?: string;
}

export interface MetricCardData {
  title: string;
  value: number;
  formattedValue: string;
  subtext?: string;
  changePercent?: number;
  changeDirection?: 'up' | 'down' | 'flat';
  changeColor?: 'green' | 'red' | 'blue' | 'orange';
  tooltip?: string;
}

export interface CostInsight {
  id: string;
  type: 'increase' | 'savings' | 'neutral' | 'warning';
  title: string;
  message: string;
  service?: string;
  amountChange?: number;
}

export interface DashboardOverview {
  /** v3.2.1: false for a closed month (labels say "October 2026", no projection) */
  isCurrentMonth?: boolean;
  periodName?: string;
  currentMonthSpend: number;
  previousMonthSpend: number;
  spendChangePercent: number;
  todayEstimated: number;
  avgDailySpend: number;
  projectedMonthEnd: number;
  projectedRange: {
    min: number;
    max: number;
  };
  topService: {
    name: string;
    amount: number;
    percentage: number;
  };
  topRegion: {
    name: string;
    amount: number;
    percentage: number;
  };
  activeServicesCount: number;
  currency: string;
  lastUpdated: string;
  isDemoMode: boolean;
  authStatus: AuthStatus;
  insights: CostInsight[];
}

export type ServiceCategory = 'Compute' | 'Storage' | 'Database' | 'Networking' | 'AI & ML' | 'Management' | 'Analytics' | 'Security' | 'Other';

export interface ServiceCostItem {
  serviceName: string;
  currentMonth: number;
  previousMonth: number;
  changeAmount: number;
  changePercent: number;
  percentOfTotal: number;
  category: ServiceCategory;
  description: string;
  plainEnglishExplanation: string;
}

export interface ServiceDetailBreakdown {
  serviceName: string;
  totalCost: number;
  previousMonthCost: number;
  changePercent: number;
  explanation: string;
  subcategories: {
    name: string;
    cost: number;
    percent: number;
    explanation: string;
  }[];
  usageTypes: {
    usageType: string;
    cost: number;
    percent: number;
    explanation: string;
  }[];
  operations: {
    operation: string;
    cost: number;
    percent: number;
    explanation: string;
  }[];
  regions: {
    region: string;
    regionName: string;
    cost: number;
    percent: number;
  }[];
}

export interface CostTimelinePoint {
  date: string;
  total: number;
  previousPeriodTotal?: number;
  forecast?: number;
  services: Record<string, number>;
}

export interface RegionCostItem {
  regionCode: string;
  regionName: string;
  cost: number;
  previousCost: number;
  percentOfTotal: number;
  changePercent: number;
  country: string;
  activeServices: number;
}

export interface DailyCostSummary {
  todayCost: number;
  yesterdayCost: number;
  sevenDayAverage: number;
  thirtyDayAverage: number;
  highestDay: {
    date: string;
    amount: number;
  };
  lowestDay: {
    date: string;
    amount: number;
  };
  dailyPoints: {
    date: string;
    dayOfWeek: string;
    amount: number;
    isToday?: boolean;
    isYesterday?: boolean;
    services: Record<string, number>;
  }[];
}

export interface CostAnomaly {
  id: string;
  service: string;
  date: string;
  currentCost: number;
  expectedCost: number;
  deviationMultiplier: number;
  severity: 'low' | 'medium' | 'high';
  title: string;
  explanation: string;
  drillDownHint: string;
}

export interface CostSavings {
  id: string;
  service: string;
  previousCost: number;
  currentCost: number;
  savedAmount: number;
  savedPercent: number;
  explanation: string;
}

export interface TagSpendingItem {
  tagKey: string;
  tagValue: string;
  cost: number;
  percentOfTotal: number;
  services: {
    name: string;
    cost: number;
  }[];
}

export interface AccountSpendingItem {
  accountId: string;
  accountName: string;
  cost: number;
  previousCost: number;
  percentOfTotal: number;
  changePercent: number;
  topServices: {
    name: string;
    cost: number;
  }[];
}

export type DeepDiveCategory = 'Compute' | 'Storage' | 'Database' | 'Networking' | 'AI & ML';

export interface CategoryBreakdown {
  category: DeepDiveCategory;
  totalCost: number;
  percentOfTotalSpend: number;
  summary: string;
  plainEnglishGuide: string;
  services: {
    serviceName: string;
    cost: number;
    percentOfCategory: number;
    components: {
      name: string;
      cost: number;
      explanation: string;
    }[];
  }[];
  recommendations: string[];
}

export interface DrillDownNode {
  level: number;
  levelName: string;
  key: string;
  name: string;
  cost: number;
  percentOfParent: number;
  changePercent?: number;
  explanation: string;
  hasChildren: boolean;
  children?: DrillDownNode[];
}

export interface SearchQueryResult {
  query: string;
  intent: 'increase_explanation' | 'service_lookup' | 'region_lookup' | 'category_lookup' | 'general';
  title: string;
  summary: string;
  highlightNumber?: string;
  relevantData: any;
  suggestedAction?: {
    page: string;
    label: string;
    params?: Record<string, string>;
  };
}

export interface MonthOption {
  value: string; // '2026-09' or '2026-10' or 'current'
  label: string; // 'September 2026' or 'October 2026 (Month-to-Date)'
  isCurrent?: boolean;
}

export interface Ec2InstanceInventoryItem {
  /** v3.2.1: AWS account that owns the resource */
  accountId?: string;
  instanceId: string;
  name: string;
  instanceType: string;
  state: 'running' | 'stopped' | 'pending' | 'shutting-down' | 'terminated' | string;
  region: string;
  regionName: string;
  privateIp?: string;
  publicIp?: string;
  launchTime?: string;
  tags: Record<string, string>;
  vpcId?: string;
  subnetId?: string;
  hourlyRate?: number;
  /** v3.2.1: true when hourlyRate comes from what AWS billed (cost / instance-hours) */
  hourlyRateIsBilled?: boolean;
  /** v3.2.1: same figures as Department Bifurcation (direct + shared + tax) */
  fullyLoadedCost?: number;
  departmentName?: string;
  costIsExact?: boolean;
  currentMonthCost?: number;
  estimatedMonthlyCost?: number;
  computeCost?: number;
  storageAndIpCost?: number;
  costBreakdown?: string;
}

export interface S3BucketInventoryItem {
  accountId?: string;
  fullyLoadedCost?: number;
  departmentName?: string;
  costIsExact?: boolean;
  name: string;
  /** v3.2.1: stored bytes per S3 storage type (CloudWatch BucketSizeBytes) */
  sizeBytesByStorageType?: Record<string, number>;
  creationDate?: string;
  region?: string;
  tags?: Record<string, string>;
  currentMonthCost?: number;
  estimatedMonthlyCost?: number;
  percentOfS3Total?: number;
  estimatedSizeGb?: number;
  storageClass?: string;
  costBreakdown?: string;
}

export interface RdsInstanceInventoryItem {
  accountId?: string;
  dbInstanceIdentifier: string;
  engine: string;
  dbInstanceClass: string;
  status: string;
  allocatedStorageGb?: number;
  region: string;
  multiAz?: boolean;
  endpoint?: string;
  currentMonthCost?: number;
  estimatedMonthlyCost?: number;
}

export interface EbsVolumeInventoryItem {
  volumeId: string;
  accountId?: string;
  region: string;
  sizeGb: number;
  volumeType: string;
  state: string;
  attachedInstanceId?: string;
  tags?: Record<string, string>;
}

export interface ResourceInventorySummary {
  scannedAt: string;
  /** v3.2.1: 'department-engine' when per-resource costs are the Department Bifurcation figures */
  costSource?: string;
  isCurrentMonth?: boolean;
  /** v3.2.1: accounts whose resources were listed (connected account + linked roles) */
  scannedAccounts?: string[];
  linkedAccounts?: { accountId: string; ok: boolean; error?: string }[];
  /** v3.2.1: parts of the scan that failed (e.g. S3 listing) */
  scanErrors?: { accountId: string; part: string; reason: string }[];
  /** v3.2.1: EBS volumes (size, type, attachment, tags) - used for exact / size-based EBS costs */
  ebsVolumes?: EbsVolumeInventoryItem[];
  billingPeriod?: string;
  totalEc2Instances: number;
  runningEc2Instances: number;
  stoppedEc2Instances: number;
  totalS3Buckets: number;
  totalRdsDatabases: number;
  totalEc2CurrentMonthCost?: number;
  totalEc2EstimatedMonthlyCost?: number;
  totalS3CurrentMonthCost?: number;
  totalS3EstimatedMonthlyCost?: number;
  activeRegions: string[];
  ec2Instances: Ec2InstanceInventoryItem[];
  s3Buckets: S3BucketInventoryItem[];
  rdsInstances: RdsInstanceInventoryItem[];
}

export interface CloudTrailActivityItem {
  eventId: string;
  eventTime: string;
  eventName: string;
  username: string;
  userType?: string;
  region: string;
  resourceName?: string;
  resourceType?: string;
  sourceIpAddress?: string;
  errorMessage?: string;
}

export interface InvoiceReconciliation {
  billingPeriod: string; // 'September 2026'
  startDate: string;     // '2026-09-01'
  endDate: string;       // '2026-10-01'
  currency: string;
  subtotalUsage: number;
  taxAmount: number;
  creditsRefundsAmount: number;
  totalInvoiceAmount: number;
  isCurrentMonthEstimate: boolean;
  lineItems: {
    serviceName: string;
    amount: number;
    percentage: number;
    isTax?: boolean;
    isCredit?: boolean;
  }[];
  /** v3.2: Cost Explorer totals split by AWS record type (Usage, Tax, Credit, Refund, ...) */
  costExplorer?: CostExplorerRecordTypeSummary;
  /** v3.2: the official AWS invoice(s) for this billing period, from the AWS Invoicing API */
  officialInvoice?: OfficialInvoiceSummary;
  /** v3.2: component-by-component comparison of Cost Explorer vs the official invoice */
  comparison?: InvoiceComparisonRow[];
}

export interface CostExplorerRecordTypeSummary {
  currency: 'USD';
  /** Usage, fees, Savings Plan / RI charges and support, before credits, discounts and tax */
  charges: number;
  /** Credits applied (negative number) */
  credits: number;
  /** Refunds (negative number) */
  refunds: number;
  /** Discounts such as EDP, bundled or private-rate discounts (negative number) */
  discounts: number;
  /** Tax charged by AWS (GST/VAT/sales tax) */
  tax: number;
  /** Net total = charges + credits + refunds + discounts + tax */
  netTotal: number;
  recordTypes: { recordType: string; amount: number; group: 'charges' | 'credits' | 'refunds' | 'discounts' | 'tax' }[];
}

export type InvoiceMatchStatus =
  | 'matched'          // official invoice found and totals agree within tolerance
  | 'variance'         // official invoice found but totals differ
  | 'not-issued'       // billing period still open, AWS has not issued the invoice yet
  | 'not-found'        // closed period but no invoice returned for this account
  | 'unavailable'      // the Invoicing API could not be called (permission / region / network)
  | 'demo';            // sample data

export interface OfficialInvoiceDocument {
  invoiceId: string;
  invoiceType: string;         // INVOICE | CREDIT_MEMO
  billingEntity: string;       // AWS | AWS_MARKETPLACE
  invoicingEntity?: string;    // e.g. Amazon Web Services India Private Limited
  issuedDate?: string;
  dueDate?: string;
  /** Amounts in the invoice's base (service) currency; CREDIT_MEMO amounts are negative */
  currency: string;
  totalBeforeTax: number;
  tax: number;
  total: number;
  discounts: number;
  /** Amounts in the payment / tax currency the customer pays in (e.g. INR for AISPL) */
  paymentCurrency?: string;
  paymentTotal?: number;
  exchangeRate?: number;
  /** v3.2.1: false for tax-invoice copies that repeat charges already on a payable invoice */
  counted?: boolean;
  /** v3.2.1: why a document is not counted (e.g. "Tax invoice for 2890419401") */
  note?: string;
}

export interface OfficialInvoiceSummary {
  status: InvoiceMatchStatus;
  message: string;
  currency?: string;
  totalBeforeTax?: number;
  tax?: number;
  discounts?: number;
  total?: number;
  paymentCurrency?: string;
  paymentTotal?: number;
  invoices: OfficialInvoiceDocument[];
  /** Absolute tolerance used for "matched" (in invoice currency) */
  tolerance?: number;
  /** Invoice total minus Cost Explorer net total (in invoice currency) */
  variance?: number;
}

export interface InvoiceComparisonRow {
  component: string;
  costExplorer: number;
  invoice: number | null;
  variance: number | null;
  currency: string;
  note?: string;
}

// ==========================================
// VERSION 2.0: DEPARTMENT BIFURCATION & TCO
// ==========================================

export interface DepartmentAllocationRule {
  id: string;
  targetDepartmentId: string;
  matchType: 'tag' | 'name_prefix' | 'name_contains' | 'resource_id';
  pattern: string; // e.g. 'Project=customer-portal' or 'backend-' or 'i-0a1b...'
  priority: number;
  description?: string;
}

export interface DepartmentDefinition {
  id: string;
  name: string;
  color: string;
  description: string;
  budget?: number;
  allocationRules: DepartmentAllocationRule[];
}

export interface ResourceCostItemTCO {
  resourceId: string;
  resourceName: string;
  resourceType: 'EC2' | 'S3' | 'RDS' | 'Bedrock' | 'Amplify' | 'Lightsail' | 'Shared' | string;
  departmentId: string;
  departmentName: string;
  departmentColor: string;
  departmentSource: 'tag' | 'rule' | 'heuristic' | 'manual' | 'unallocated';
  region: string;
  regionName: string;
  state?: string;
  computeCost: number;
  storageCost: number;
  networkingCost: number;
  otherCost: number;
  totalCost: number;
  monthlyRunRate: number;
  costFormula: string;
  nonTechnicalSummary: string;
  tags?: Record<string, string>;
  rawItem?: any;
  /** v3.2.1: AWS service and account of the line */
  serviceName?: string;
  accountId?: string;
  /** v3.2.1: shared costs traced / allocated to this line */
  allocatedSharedNetwork?: number;
  allocatedSharedPlatform?: number;
  allocatedTax?: number;
  /** direct + shared network + shared platform + tax */
  fullyLoadedCost?: number;
  sharedBreakdown?: { pool: string; kind: 'network' | 'platform' | 'tax'; amount: number; basis: string }[];
  /** v3.2.1: the parts of the direct cost (e.g. instance hours, EBS volumes, public IPv4, data transfer) */
  components?: ResourceCostComponent[];
}

export interface ResourceCostComponent {
  service: string;
  label: string;
  amount: number;
  computeCost: number;
  storageCost: number;
  networkingCost: number;
  otherCost: number;
  basis: string;
  exact: boolean;
}
 
export interface DepartmentSharedNetworkAllocation {
  networkCategory: string; // e.g. 'NAT Gateway', 'Inter-AZ Transfer', 'Internet Egress', 'Route 53 DNS', 'Public IPv4'
  cost: number;
  percentage: number;
  basis: string;
}

export interface DepartmentCostSummary {
  departmentId: string;
  departmentName: string;
  color: string;
  description: string;
  budget?: number;
  budgetUsedPercent?: number;
  projectedMonthEnd?: number;
  budgetStatus?: 'on_track' | 'approaching_limit' | 'exceeded';
  totalCost: number; // Fully loaded or primary department total
  directCost?: number; // Sum of direct assigned EC2, S3, RDS
  allocatedSharedNetworkCost?: number; // Department's bifurcated share of shared networking
  fullyLoadedTotalCost?: number; // directCost + allocatedSharedNetworkCost
  percentageOfBill: number;
  computeCost: number;
  storageCost: number;
  networkingCost: number; // Dedicated direct networking
  otherCost: number;
  resourceCount: number;
  resources: ResourceCostItemTCO[];
  sharedNetworkAllocations?: DepartmentSharedNetworkAllocation[];
  allocatedSharedPlatformCost?: number; // Department's bifurcated share of shared platform & foundation baseline
  fullyLoadedWithPlatformCost?: number; // directCost + allocatedSharedNetworkCost + allocatedSharedPlatformCost
  sharedPlatformAllocations?: { serviceName: string; cost: number; percentage: number; basis: string }[];
}

export interface SharedPlatformDepartmentAllocation {
  departmentId: string;
  departmentName: string;
  departmentColor: string;
  allocatedCost: number;
  allocatedPercentage: number;
  allocationBasis: string;
}

export interface SharedPlatformServiceItem {
  serviceName: string;
  category: string;
  cost: number;
  percentage: number;
  explanation: string;
  nonTechnicalGuide: string;
  departmentAllocations?: SharedPlatformDepartmentAllocation[];
}

export interface SharedNetworkDepartmentAllocation {
  departmentId: string;
  departmentName: string;
  departmentColor: string;
  allocatedCost: number;
  allocatedPercentage: number;
  allocationBasis: string;
}

export interface SharedNetworkTraceItem {
  id: string;
  resourceName: string;
  networkCategory: 'NAT Gateway' | 'Inter-AZ Transfer' | 'Internet Egress' | 'DNS (Route 53)' | 'Public / Elastic IPs' | 'Transit Gateway / VPN' | 'CloudFront CDN' | 'VPC Networking' | string;
  costDriver: string;
  region: string;
  regionName: string;
  totalCost: number;
  departmentAllocations: SharedNetworkDepartmentAllocation[];
  recommendation: string;
}

export interface DepartmentBifurcationReport {
  billingPeriod: string;
  totalOfficialBill: number;
  totalDepartmentAllocated: number;
  totalDirectCost?: number;
  totalSharedNetworkCost?: number;
  totalSharedPlatform: number;
  totalFullyLoadedAllocated?: number;
  taxesAndCredits: number;
  reconciliationVariance: number; // Remaining difference after the balancing adjustment
  isReconciled: boolean;
  /** v3.1: gap between the bill total and the attributed sum BEFORE balancing (positive = unattributed spend). */
  balancingAdjustment?: number;
  /** v3.1: true when the figures are sample data, not the connected AWS account. */
  isDemoMode?: boolean;
  dataSource?: 'aws-cost-explorer' | 'demo';
  /** v3.2: how direct costs were assigned: exact tags, inventory estimates, or sample data */
  allocationMethod?: 'tags' | 'inventory-estimate' | 'demo';
  /** v3.2: the cost allocation tag key used when allocationMethod is 'tags' */
  allocationTagKey?: string;
  /** v3.2: tax charged by AWS (included in the shared platform pool) */
  taxAmount?: number;
  /** v3.2: credits, refunds and discounts (negative; already netted into service amounts) */
  creditsAmount?: number;
  departments: DepartmentCostSummary[];
  unallocatedResources: ResourceCostItemTCO[];
  /** v3.2.1: shared costs carried by unallocated lines */
  unallocatedSharedNetworkCost?: number;
  unallocatedSharedPlatformCost?: number;
  unallocatedFullyLoadedCost?: number;
  sharedTracing?: {
    taxTracedByAccount: boolean;
    accountTaxRates: { accountId: string; rate: number }[];
    publicIpv4Traced: number;
    /** v3.2.1: spend priced exactly from cost allocation tags, and the tag keys used */
    exactByTags?: number;
    tagKeysUsed?: string[];
    scannedAccounts: string[];
    /** accounts with spend whose resources are not listed (no linked role) */
    accountsWithoutInventory: string[];
    scanErrors?: { accountId: string; part: string; reason: string }[];
  };
  sharedPlatformServices: SharedPlatformServiceItem[];
  sharedNetworkTraceability?: SharedNetworkTraceItem[];
  availableDepartments: DepartmentDefinition[];
}

// ==========================================
// VERSION 3.0: FINOPS WASTE HUNTER, FORECASTING,
// MULTI-CURRENCY & ENTERPRISE GOVERNANCE
// ==========================================

export type WasteResourceType =
  | 'EBS_UNATTACHED'
  | 'EC2_STOPPED'
  | 'EC2_IDLE'
  | 'UNUSED_ELASTIC_IP'
  | 'S3_INACTIVE_TIER';

export interface WasteResourceItem {
  id: string;
  resourceId: string;
  name: string;
  resourceType: WasteResourceType;
  typeName: string;
  region: string;
  monthlyCost: number;
  savingsPotential: number;
  severity: 'critical' | 'high' | 'medium' | 'low';
  daysInactive?: number;
  nonTechnicalRemediation: string;
  details?: string;
  tags?: Record<string, string>;
}

export interface WasteHunterReport {
  scannedAt: string;
  /** v3.1: true when this is sample data rather than a live scan */
  isDemoMode?: boolean;
  totalPotentialMonthlySavings: number;
  totalWasteItems: number;
  summaryByCategory: {
    unattachedEbs: { count: number; savings: number };
    stoppedEc2: { count: number; savings: number };
    idleEc2: { count: number; savings: number };
    unusedElasticIps: { count: number; savings: number };
    s3Inefficient: { count: number; savings: number };
  };
  items: WasteResourceItem[];
}

export interface ForecastPoint {
  date: string;
  dayOfMonth: number;
  actualSpend?: number;
  projectedSpend?: number;
  minConfidence?: number;
  maxConfidence?: number;
}

export interface CostForecastReport {
  /** v3.2.1: What-If inputs from your own bill */
  whatIf?: {
    t3LargeMonthly: number;
    t3LargeRateSource: string;
    weekendSavingsMonthly: number;
    weekendInstances: string[];
  };
  billingPeriod: string;
  currentMonthSpend: number;
  daysElapsed: number;
  daysInMonth: number;
  runRateDaily: number;
  previousMonthSpend: number;
  projectedMonthEnd: number;
  projectedGrowthPercent: number;
  confidenceInterval: {
    min: number;
    expected: number;
    max: number;
  };
  dailyPoints: ForecastPoint[];
  keyDrivers: {
    serviceName: string;
    projectedCost: number;
    growthPercent: number;
    driverSummary: string;
  }[];
}

export type CurrencyCode = 'USD' | 'INR' | 'EUR' | 'GBP';

export interface CurrencyConfig {
  code: CurrencyCode;
  symbol: string;
  label: string;
  rateToUsd: number; // 1 USD in target currency
  taxMultiplier?: number; // e.g. 1.18 for 18% GST display
  taxLabel?: string;
}

export type UserRole = 'admin' | 'finance' | 'devops' | 'viewer';

export interface RoleDefinition {
  id: UserRole;
  label: string;
  description: string;
  badgeColor: string;
  allowedNavItems: string[];
}

