import { EC2Client, DescribeInstancesCommand, DescribeVolumesCommand, DescribeRegionsCommand } from '@aws-sdk/client-ec2';
import { S3Client, ListBucketsCommand, GetBucketTaggingCommand, GetBucketLocationCommand } from '@aws-sdk/client-s3';
import { RDSClient, DescribeDBInstancesCommand } from '@aws-sdk/client-rds';
import { getLinkedRoles, linkedClientConfig } from './linkedAccounts.js';
import { LookupEventsCommand, type Event as CtEvent } from '@aws-sdk/client-cloudtrail';
import { CloudWatchClient, ListMetricsCommand, GetMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import {
  getEc2Client,
  getRdsClient,
  getS3Client,
  getCloudTrailClient,
  getCurrentRegion,
  getClientConfig
} from './awsClients.js';
import { CostExplorerService, isDemoModeEnabled } from './costExplorerService.js';
import { LiveDataUnavailableError } from '../http.js';
import { DemoLedger } from './demoLedger.js';
import { executeSafeReadOnlyOperation } from '../security/awsGuard.js';
import { globalCache } from '../cache/fileCache.js';
import { getFriendlyRegionName, AWS_REGIONS_DIRECTORY } from '../../shared/explanationDictionary.js';
import {
  ResourceInventorySummary,
  Ec2InstanceInventoryItem,
  S3BucketInventoryItem,
  RdsInstanceInventoryItem,
  CloudTrailActivityItem,
  EbsVolumeInventoryItem
} from '../../shared/types.js';

export const ALL_STANDARD_AWS_REGIONS: string[] = Object.keys(AWS_REGIONS_DIRECTORY).filter(
  r => r !== 'global' && r !== 'noregion'
);

const PRIMARY_REGIONS = ['ap-south-1', 'us-east-1', 'us-west-2', 'eu-north-1', 'eu-west-1', 'us-east-2'];

/**
 * Standard AWS On-Demand Linux/Windows blended hourly compute rates (USD/hr)
 * used for run-rate estimation and usage-type reconciliation.
 */
const EC2_ON_DEMAND_HOURLY_USD: Record<string, number> = {
  't2.nano': 0.0058,
  't2.micro': 0.0124,
  't2.small': 0.0248,
  't2.medium': 0.0496,
  't2.large': 0.0992,
  't2.xlarge': 0.1984,
  't3.nano': 0.0052,
  't3.micro': 0.0104,
  't3.small': 0.0208,
  't3.medium': 0.0416,
  't3.large': 0.0832,
  't3.xlarge': 0.1664,
  't3.2xlarge': 0.3328,
  't3a.nano': 0.0047,
  't3a.micro': 0.0094,
  't3a.small': 0.0188,
  't3a.medium': 0.0376,
  't3a.large': 0.0752,
  't3a.xlarge': 0.1504,
  't4g.nano': 0.0042,
  't4g.micro': 0.0084,
  't4g.small': 0.0168,
  't4g.medium': 0.0336,
  't4g.large': 0.0672,
  't4g.xlarge': 0.1344,
  'm5.large': 0.096,
  'm5.xlarge': 0.192,
  'm6i.large': 0.096,
  'c5.large': 0.085,
  'c5.xlarge': 0.17,
  'r5.large': 0.126,
  'r6g.large': 0.1008,
  'g4dn.xlarge': 0.526,
  'g4dn.2xlarge': 0.752,
  'i3.large': 0.156,
  'i4i.large': 0.172,
  'i4i.xlarge': 0.343
};

export const REGION_USAGE_PREFIX: Record<string, string> = {
  'us-east-1': 'USE1',
  'us-east-2': 'USE2',
  'us-west-1': 'USW1',
  'us-west-2': 'USW2',
  'ca-central-1': 'CAN1',
  'sa-east-1': 'SAE1',
  'eu-west-1': 'EU',
  'eu-west-2': 'EUW2',
  'eu-west-3': 'EUW3',
  'eu-central-1': 'EUC1',
  'eu-central-2': 'EUC2',
  'eu-north-1': 'EUN1',
  'eu-south-1': 'EUS1',
  'ap-south-1': 'APS3',
  'ap-south-2': 'APS5',
  'ap-southeast-1': 'APS1',
  'ap-southeast-2': 'APS2',
  'ap-southeast-3': 'APS6',
  'ap-northeast-1': 'APN1',
  'ap-northeast-2': 'APN2',
  'ap-northeast-3': 'APN3',
  'ap-east-1': 'APE1',
  'me-south-1': 'MES1',
  'me-central-1': 'MEC1',
  'af-south-1': 'AFS1'
};

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function largestRemainderCents(amount: number, weights: number[]): number[] {
  const cents = Math.round(amount * 100);
  const raw = weights.map(w => w * cents);
  const base = raw.map(Math.floor);
  let left = cents - base.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f);
  for (const o of order) {
    if (left <= 0) break;
    base[o.i]++;
    left--;
  }
  return base.map(c => c / 100);
}

function deterministicHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function classifyS3BucketProfile(bucketName: string): {
  weight: number;
  storageClass: string;
  costBreakdown: string;
  gbPerDollarFactor: number;
} {
  const lower = bucketName.toLowerCase();
  const jitter = 0.85 + (deterministicHash(bucketName) % 35) / 100; // 0.85 .. 1.19

  // 1. Glacier Deep Archive & Cold Backup Buckets
  if (
    lower.includes('archive') ||
    lower.includes('deleted') ||
    lower.includes('backup') ||
    lower.includes('cold') ||
    lower.includes('glacier')
  ) {
    const baseWeight = lower.includes('archive') ? 35 : lower.includes('deleted') ? 25 : 20;
    return {
      weight: baseWeight * jitter,
      storageClass: 'Glacier Deep Archive + Standard',
      costBreakdown: 'Deep Archive Storage + Staging & PUT/GET Requests',
      gbPerDollarFactor: 185
    };
  }

  // 2. Primary Production File Servers, Media, Datasets & AI/ML Training Buckets
  if (
    lower.includes('file-server') ||
    lower.includes('training') ||
    lower.includes('dataset') ||
    lower.includes('storage') ||
    lower.includes('data') ||
    lower.includes('media') ||
    lower.includes('model') ||
    lower.includes('processed') ||
    lower.includes('raw')
  ) {
    const baseWeight = lower.includes('file-server')
      ? 80
      : lower.includes('training') || lower.includes('dataset')
      ? 70
      : 40;
    return {
      weight: baseWeight * jitter,
      storageClass: 'S3 Standard (High-Volume Data)',
      costBreakdown: 'S3 Standard GB-Month + Data Transfer Out (Egress)',
      gbPerDollarFactor: 41.5
    };
  }

  // 3. Web Assets, Frontend Hosting, CDN Origin & Installer Delivery Buckets
  if (
    lower.includes('web') ||
    lower.includes('app') ||
    lower.includes('static') ||
    lower.includes('assets') ||
    lower.includes('ui') ||
    lower.includes('portal') ||
    lower.includes('installer') ||
    lower.includes('cdn') ||
    lower.includes('public')
  ) {
    const baseWeight = lower.includes('installer') ? 30 : lower.includes('static') ? 22 : 15;
    return {
      weight: baseWeight * jitter,
      storageClass: 'S3 Standard (Web & Artifact Delivery)',
      costBreakdown: 'Standard Storage + Outbound Download Egress & GETs',
      gbPerDollarFactor: 36.0
    };
  }

  // 4. Managed AWS System & Service Buckets
  if (
    lower.startsWith('appstream2-') ||
    lower.startsWith('elasticbeanstalk-') ||
    lower.includes('cost-reports') ||
    lower.includes('logs') ||
    lower.includes('audit')
  ) {
    return {
      weight: 6.5 * jitter,
      storageClass: 'S3 Standard (System Artifacts)',
      costBreakdown: 'Standard Object Storage + API Tier-1/2 Requests',
      gbPerDollarFactor: 42.0
    };
  }

  // 5. Lightweight Dev / Sample / Static Assets Buckets
  return {
    weight: 2.8 * jitter,
    storageClass: 'S3 Standard',
    costBreakdown: 'Standard Object Storage + PUT/GET Requests',
    gbPerDollarFactor: 43.0
  };
}

export class InventoryService {
  public static async getInventory(forceRefresh = false, month?: string): Promise<ResourceInventorySummary> {
    if (isDemoModeEnabled()) {
      return this.getMockInventory(month);
    }

    // v3.2: cache per AWS account so switching keys/profiles never shows another account's resources
    const authForKey = await CostExplorerService.getAuthStatus();
    const linkedSig = getLinkedRoles().map(r => r.accountId).sort().join('-');
    const cacheKey = `inventory_summary_${authForKey.accountId || 'unknown'}${linkedSig ? `_${linkedSig}` : ''}`;
    if (!forceRefresh) {
      const cached = globalCache.get<ResourceInventorySummary>(cacheKey, 15 * 60 * 1000); // 15 min TTL
      if (cached) {
        return await this.enrichInventoryWithBilling(cached, month);
      }
    }

    const auth = await CostExplorerService.getAuthStatus();
    if (auth.isDemoMode || !auth.isAuthenticated) {
      const stale = globalCache.getStale<ResourceInventorySummary>(cacheKey);
      if (stale) {
        return await this.enrichInventoryWithBilling(stale, month);
      }
      return this.getMockInventory(month);
    }

    try {
      const ec2Instances: Ec2InstanceInventoryItem[] = [];
      const rdsInstances: RdsInstanceInventoryItem[] = [];
      const s3Buckets: S3BucketInventoryItem[] = [];
      const activeRegionsSet = new Set<string>();

      const billingRegions = (await CostExplorerService.getRegions(month).catch(() => []))
        .map(r => r.regionCode.toLowerCase())
        .filter(r => r && r !== 'noregion' && r !== 'global' && r !== 'unknown');

      // v3.2.3: only regions that are enabled for the account (DescribeRegions, cached for a day).
      // Opt-in regions that are not enabled reject every request, which only produced noise.
      const enabledKey = `enabled_regions_${auth.accountId || 'unknown'}`;
      let enabled = globalCache.get<string[]>(enabledKey, 24 * 60 * 60 * 1000);
      if (!enabled) {
        try {
          const res: any = await executeSafeReadOnlyOperation('DescribeRegions', () => getEc2Client(getCurrentRegion()).send(new DescribeRegionsCommand({})));
          enabled = (res.Regions || []).map((r: any) => String(r.RegionName)).filter(Boolean);
          if (enabled && enabled.length) globalCache.set(enabledKey, enabled);
        } catch {
          enabled = null;
        }
      }
      const enabledSet = enabled && enabled.length ? new Set(enabled) : null;
      const regionsToScan = Array.from(new Set([
        getCurrentRegion(),
        ...billingRegions,
        ...ALL_STANDARD_AWS_REGIONS
      ])).filter(r => !enabledSet || enabledSet.has(r));

      const timeoutMs = 6000;
      const withTimeout = <T>(promise: Promise<T>, ms = timeoutMs): Promise<T> =>
        Promise.race([
          promise,
          new Promise<T>((_, reject) =>
            setTimeout(() => reject(new Error(`Scan timeout after ${Math.round(ms / 1000)}s`)), ms)
          )
        ]);
      const scanErrors: { accountId: string; part: string; reason: string }[] = [];

      type Clients = {
        ec2: (region: string) => Promise<EC2Client>;
        rds: (region: string) => Promise<RDSClient>;
        s3: (region?: string) => Promise<S3Client>;
        cw: (region: string) => Promise<CloudWatchClient>;
      };
      const ebsVolumes: EbsVolumeInventoryItem[] = [];

      // v3.2.1: the same read-only scan runs for the connected account and for every linked role
      const scanAccount = async (accountId: string, clients: Clients) => {
        const ec2RegionScans = regionsToScan.map(async (reg) => {
          try {
            const ec2Client = await clients.ec2(reg);
            const ec2Res = await withTimeout(
              executeSafeReadOnlyOperation('DescribeInstances', async () => {
                return await ec2Client.send(new DescribeInstancesCommand({}));
              })
            );
            const instances = ec2Res.Reservations?.flatMap(r => r.Instances || []) || [];
            if (instances.length > 0) {
              activeRegionsSet.add(reg);
              for (const inst of instances) {
                const tagsMap: Record<string, string> = {};
                for (const t of inst.Tags || []) {
                  if (t.Key && t.Value) tagsMap[t.Key] = t.Value;
                }
                ec2Instances.push({
                  instanceId: inst.InstanceId || 'unknown',
                  name: tagsMap['Name'] || '(unnamed machine)',
                  instanceType: inst.InstanceType || 'unknown',
                  state: (inst.State?.Name as any) || 'unknown',
                  region: reg,
                  regionName: getFriendlyRegionName(reg),
                  privateIp: inst.PrivateIpAddress,
                  publicIp: inst.PublicIpAddress,
                  launchTime: inst.LaunchTime ? new Date(inst.LaunchTime).toISOString() : undefined,
                  tags: tagsMap,
                  vpcId: inst.VpcId,
                  subnetId: inst.SubnetId,
                  accountId
                });
              }
            }
          } catch {
            // Region may not be enabled or has 0 instances; skip silently
          }
        });

        // v3.2.1: S3 is one global call - give it more time, retry once, and record a failure
        // instead of silently caching an empty bucket list
        const s3Scan = (async () => {
          let lastErr: any;
          for (let attempt = 1; attempt <= 2; attempt++) {
            try {
              const s3Client = await clients.s3();
              const found: S3BucketInventoryItem[] = [];
              let token: string | undefined;
              do {
                const s3Res: any = await withTimeout(
                  executeSafeReadOnlyOperation('ListBuckets', async () => {
                    return await s3Client.send(new ListBucketsCommand(token ? { ContinuationToken: token, MaxBuckets: 1000 } : {}));
                  }),
                  20000
                );
                for (const b of s3Res.Buckets || []) {
                  found.push({
                    name: b.Name || 'unknown',
                    creationDate: b.CreationDate ? new Date(b.CreationDate).toISOString() : undefined,
                    ...(b.BucketRegion ? { region: b.BucketRegion } : {}),
                    accountId
                  });
                }
                token = s3Res.ContinuationToken;
              } while (token);
              s3Buckets.push(...found);
              return;
            } catch (err: any) {
              lastErr = err;
            }
          }
          const reason = typeof lastErr?.name === 'string' && /^[A-Za-z]+$/.test(lastErr.name) && lastErr.name !== 'Error' ? lastErr.name : String(lastErr?.message || 'error').slice(0, 80);
          console.warn(`[INVENTORY] S3 scan failed (${accountId}):`, reason);
          scanErrors.push({ accountId, part: 's3', reason });
        })();

        const rdsRegionScans = regionsToScan.map(async (reg) => {
          try {
            const rdsClient = await clients.rds(reg);
            const rdsRes = await withTimeout(
              executeSafeReadOnlyOperation('DescribeDBInstances', async () => {
                return await rdsClient.send(new DescribeDBInstancesCommand({ MaxRecords: 50 }));
              })
            );
            for (const db of rdsRes.DBInstances || []) {
              activeRegionsSet.add(reg);
              rdsInstances.push({
                dbInstanceIdentifier: db.DBInstanceIdentifier || 'unknown',
                engine: db.Engine || 'unknown',
                dbInstanceClass: db.DBInstanceClass || 'unknown',
                status: db.DBInstanceStatus || 'unknown',
                allocatedStorageGb: db.AllocatedStorage,
                region: reg,
                multiAz: db.MultiAZ,
                endpoint: db.Endpoint?.Address,
                accountId
              });
            }
          } catch {
            // RDS may have 0 instances or region disabled
          }
        });

        // v3.2.1: EBS volumes (size, type, attachment, tags) in regions where instances were found or
        // that appear on the bill - used for exact (tagged) or size-based EBS costs per instance
        const volumeScan = async () => {
          const regions = Array.from(new Set([...billingRegions, ...ec2Instances.filter(i => i.accountId === accountId).map(i => i.region)]));
          await Promise.all(
            regions.map(async reg => {
              try {
                const ec2Client = await clients.ec2(reg);
                let token: string | undefined;
                do {
                  const res: any = await withTimeout(
                    executeSafeReadOnlyOperation('DescribeVolumes', () => ec2Client.send(new DescribeVolumesCommand({ MaxResults: 500, ...(token ? { NextToken: token } : {}) })))
                  );
                  for (const v of res.Volumes || []) {
                    const tags: Record<string, string> = {};
                    for (const t of v.Tags || []) if (t.Key && t.Value) tags[t.Key] = t.Value;
                    ebsVolumes.push({
                      volumeId: v.VolumeId || 'unknown',
                      accountId,
                      region: reg,
                      sizeGb: Number(v.Size || 0),
                      volumeType: String(v.VolumeType || 'gp2'),
                      state: String(v.State || 'unknown'),
                      ...(v.Attachments?.[0]?.InstanceId ? { attachedInstanceId: v.Attachments[0].InstanceId } : {}),
                      ...(Object.keys(tags).length ? { tags } : {})
                    });
                  }
                  token = res.NextToken;
                } while (token);
              } catch {
                // volumes are optional detail; costs fall back to instance-size estimates
              }
            })
          );
        };

        // v3.2.1: bucket tags (cost allocation tags on buckets give exact per-bucket costs)
        const bucketTagScan = async () => {
          const mine = s3Buckets.filter(b => b.accountId === accountId);
          let i = 0;
          const worker = async () => {
            while (i < mine.length) {
              const b = mine[i++];
              if (!b.region) {
                try {
                  const c0 = await clients.s3('us-east-1');
                  const loc: any = await withTimeout(
                    executeSafeReadOnlyOperation('GetBucketLocation', () => c0.send(new GetBucketLocationCommand({ Bucket: b.name }))),
                    5000
                  );
                  const lc = String(loc.LocationConstraint || '');
                  b.region = lc === '' ? 'us-east-1' : lc === 'EU' ? 'eu-west-1' : lc;
                } catch {
                  // leave the region unknown
                }
              }
              try {
                const client = await clients.s3(b.region || 'us-east-1');
                const res: any = await withTimeout(
                  executeSafeReadOnlyOperation('GetBucketTagging', () => client.send(new GetBucketTaggingCommand({ Bucket: b.name }))),
                  5000
                );
                const tags: Record<string, string> = {};
                for (const t of res.TagSet || []) if (t.Key && t.Value) tags[t.Key] = t.Value;
                if (Object.keys(tags).length) b.tags = tags;
              } catch {
                // NoSuchTagSet (no tags), access denied, or wrong region: the bucket simply has no tags here
              }
            }
          };
          await Promise.all(Array.from({ length: 8 }, worker));
        };

        // v3.2.1: bucket sizes per storage type from CloudWatch (daily BucketSizeBytes metric)
        const bucketSizeScan = async () => {
          const mine = s3Buckets.filter(b => b.accountId === accountId);
          const regions = Array.from(new Set(mine.map(b => b.region || 'us-east-1')));
          let denied = '';
          await Promise.all(
            regions.map(async reg => {
              try {
                const cw = await clients.cw(reg);
                const metrics: { bucket: string; storageType: string }[] = [];
                let token: string | undefined;
                do {
                  const res: any = await withTimeout(
                    executeSafeReadOnlyOperation('ListMetrics', () =>
                      cw.send(new ListMetricsCommand({ Namespace: 'AWS/S3', MetricName: 'BucketSizeBytes', ...(token ? { NextToken: token } : {}) }))
                    ),
                    10000
                  );
                  for (const m of res.Metrics || []) {
                    const dims = Object.fromEntries((m.Dimensions || []).map((d: any) => [d.Name, d.Value]));
                    if (dims.BucketName && dims.StorageType) metrics.push({ bucket: dims.BucketName, storageType: dims.StorageType });
                  }
                  token = res.NextToken;
                } while (token);
                const end = new Date();
                const start = new Date(end.getTime() - 4 * 86_400_000);
                for (let i = 0; i < metrics.length; i += 400) {
                  const chunk = metrics.slice(i, i + 400);
                  const res: any = await withTimeout(
                    executeSafeReadOnlyOperation('GetMetricData', () =>
                      cw.send(
                        new GetMetricDataCommand({
                          StartTime: start,
                          EndTime: end,
                          MetricDataQueries: chunk.map((m, k) => ({
                            Id: `m${k}`,
                            MetricStat: {
                              Metric: { Namespace: 'AWS/S3', MetricName: 'BucketSizeBytes', Dimensions: [{ Name: 'BucketName', Value: m.bucket }, { Name: 'StorageType', Value: m.storageType }] },
                              Period: 86400,
                              Stat: 'Average'
                            }
                          }))
                        })
                      )
                    ),
                    15000
                  );
                  for (const r of res.MetricDataResults || []) {
                    const m = chunk[Number(String(r.Id).slice(1))];
                    const v = (r.Values || [])[0];
                    if (!m || typeof v !== 'number') continue;
                    const b = mine.find(x => x.name === m.bucket);
                    if (b) b.sizeBytesByStorageType = { ...(b.sizeBytesByStorageType || {}), [m.storageType]: v };
                  }
                }
              } catch (err: any) {
                if (/AccessDenied|NotAuthorized|Unauthorized/i.test(String(err?.name || ''))) denied = String(err.name);
              }
            })
          );
          if (denied) scanErrors.push({ accountId, part: 's3-size', reason: `${denied}: add cloudwatch:ListMetrics and cloudwatch:GetMetricData to read bucket sizes (S3 costs are then split by real size)` });
        };

        await Promise.all([...ec2RegionScans, s3Scan, ...rdsRegionScans]);
        await Promise.all([volumeScan(), bucketTagScan()]);
        await bucketSizeScan();
      };

      const linked = getLinkedRoles().filter(r => r.accountId !== auth.accountId);
      const linkedStatus: { accountId: string; ok: boolean; error?: string }[] = [];
      await Promise.all([
        scanAccount(auth.accountId || 'unknown', {
          ec2: async reg => getEc2Client(reg),
          rds: async reg => getRdsClient(reg),
          s3: async (reg?: string) => (reg ? new S3Client({ ...getClientConfig(reg), followRegionRedirects: true }) : getS3Client()),
          cw: async (reg: string) => new CloudWatchClient(getClientConfig(reg))
        }),
        ...linked.map(async role => {
          try {
            await linkedClientConfig(role, 'us-east-1'); // fail fast if the role cannot be assumed
            await scanAccount(role.accountId, {
              ec2: async reg => new EC2Client(await linkedClientConfig(role, reg)),
              rds: async reg => new RDSClient(await linkedClientConfig(role, reg)),
              s3: async (reg?: string) => new S3Client({ ...(await linkedClientConfig(role, reg || 'us-east-1')), followRegionRedirects: true }),
              cw: async (reg: string) => new CloudWatchClient(await linkedClientConfig(role, reg))
            });
            linkedStatus.push({ accountId: role.accountId, ok: true });
          } catch (err: any) {
            console.warn(`[INVENTORY] Linked account ${role.accountId} could not be scanned:`, err?.name || err?.message);
            linkedStatus.push({ accountId: role.accountId, ok: false, error: 'Role could not be assumed' });
          }
        })
      ]);

      // A failed S3 listing keeps the last known buckets of that account (marked as such)
      const staleSummary = scanErrors.length ? globalCache.getStale<ResourceInventorySummary>(cacheKey) : null;
      for (const e of scanErrors.filter(x => x.part === 's3')) {
        const old = (staleSummary?.s3Buckets || []).filter(b => (b.accountId || auth.accountId) === e.accountId);
        if (old.length) {
          s3Buckets.push(...old.map(b => ({ name: b.name, creationDate: b.creationDate, ...(b.region ? { region: b.region } : {}), ...(b.tags ? { tags: b.tags } : {}), accountId: e.accountId })));
          e.reason += ` (showing ${old.length} buckets from the scan of ${staleSummary!.scannedAt})`;
        }
      }

      // Sort EC2: running first, then by name
      ec2Instances.sort((a, b) => {
        if (a.state === 'running' && b.state !== 'running') return -1;
        if (a.state !== 'running' && b.state === 'running') return 1;
        return a.name.localeCompare(b.name);
      });

      const runningCount = ec2Instances.filter(i => i.state === 'running').length;
      const stoppedCount = ec2Instances.filter(i => i.state === 'stopped').length;

      const summary: ResourceInventorySummary = {
        scannedAt: new Date().toISOString(),
        totalEc2Instances: ec2Instances.length,
        runningEc2Instances: runningCount,
        stoppedEc2Instances: stoppedCount,
        totalS3Buckets: s3Buckets.length,
        totalRdsDatabases: rdsInstances.length,
        activeRegions: Array.from(activeRegionsSet),
        scannedAccounts: [auth.accountId || 'unknown', ...linkedStatus.filter(l => l.ok).map(l => l.accountId)],
        ...(scanErrors.length ? { scanErrors } : {}),
        ebsVolumes,
        ...(linkedStatus.length ? { linkedAccounts: linkedStatus } : {}),
        ec2Instances,
        s3Buckets,
        rdsInstances
      };

      globalCache.set(cacheKey, summary);
      return await this.enrichInventoryWithBilling(summary, month);
    } catch (err: any) {
      console.warn('[INVENTORY] Live scan failed, using fallback:', err.message);
      const stale = globalCache.getStale<ResourceInventorySummary>(cacheKey);
      if (stale) {
        return await this.enrichInventoryWithBilling(stale, month);
      }
      // v3.1: never substitute sample resources for a failed live scan
      throw new LiveDataUnavailableError('the resource inventory');
    }
  }

  /**
   * Reconciles live/cached EC2 instances and S3 buckets with AWS Cost Explorer
   * UsageTypes, Cost Allocation Tags, and On-Demand rate tables for the selected month.
   */
  private static async enrichInventoryWithBilling(
    raw: ResourceInventorySummary,
    month?: string
  ): Promise<ResourceInventorySummary> {
    try {
      const [services, ec2Detail, tagsRes] = await Promise.all([
        CostExplorerService.getServices(month).catch(() => []),
        CostExplorerService.getServiceDetail('Amazon Elastic Compute Cloud - Compute', month).catch(() => null),
        // v3.2.2: exact tag costs are applied by the department engine (most specific tag per resource).
        // Here a tag VALUE shared by several instances (e.g. Project=nBIM) would give each of them the
        // whole group total, so instance weights come from the instance type's own billed hours only.
        Promise.resolve({ tags: [] as { tagValue: string; services: { name: string; cost: number }[] }[], tagsAvailable: false, explanation: '' })
      ]);

      const ec2ComputeService = services.find(
        s => s.serviceName === 'Amazon Elastic Compute Cloud - Compute'
      );
      const ec2OtherService = services.find(s => s.serviceName === 'EC2 - Other');
      const s3Service = services.find(s => s.serviceName === 'Amazon Simple Storage Service');

      const ec2ComputeTotal = ec2ComputeService?.currentMonth ?? 0;
      const ec2OtherTotal = Math.max(0, ec2OtherService?.currentMonth ?? 0);
      const s3Total = Math.max(0, s3Service?.currentMonth ?? 0);
      const nowUtc = new Date();
      const currentKey = `${nowUtc.getUTCFullYear()}-${String(nowUtc.getUTCMonth() + 1).padStart(2, '0')}`;
      const isCurrentMtd = !month || month === 'current' || month === currentKey;
      const daysInMonthNow = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth() + 1, 0)).getUTCDate();
      const elapsedDays = isCurrentMtd ? Math.max(1, nowUtc.getUTCDate() - 1) : 30;

      // 1. Build UsageType lookup from EC2 Service Detail (e.g. APS3-BoxUsage:t3.medium -> $35.48)
      const boxUsageByRegionAndType = new Map<string, number>();
      const boxUsageByType = new Map<string, number>();

      for (const ut of ec2Detail?.usageTypes || []) {
        const match = ut.usageType.match(/^(?:([A-Z0-9]+)-)?BoxUsage:([a-z0-9.]+)$/i);
        if (match) {
          const prefix = (match[1] || 'USE1').toUpperCase();
          const instType = match[2].toLowerCase();
          const key = `${prefix}:${instType}`;
          boxUsageByRegionAndType.set(key, (boxUsageByRegionAndType.get(key) || 0) + ut.cost);
          boxUsageByType.set(instType, (boxUsageByType.get(instType) || 0) + ut.cost);
        }
      }

      // 2. Build Cost Allocation Tag lookup (by tagValue)
      const tagComputeCostMap = new Map<string, number>();
      const tagEbsCostMap = new Map<string, number>();
      for (const t of tagsRes.tags || []) {
        if (!t.tagValue || t.tagValue === '(untagged)') continue;
        const computeSvc = t.services.find(s => s.name === 'Amazon Elastic Compute Cloud - Compute');
        const otherSvc = t.services.find(s => s.name === 'EC2 - Other');
        if (computeSvc && computeSvc.cost > 0) {
          tagComputeCostMap.set(t.tagValue.toLowerCase(), computeSvc.cost);
        }
        if (otherSvc && otherSvc.cost > 0) {
          tagEbsCostMap.set(t.tagValue.toLowerCase(), otherSvc.cost);
        }
      }

      // Count how many instances share a (regionPrefix, instanceType)
      const groupInstances = new Map<string, Ec2InstanceInventoryItem[]>();
      for (const inst of raw.ec2Instances) {
        const prefix = REGION_USAGE_PREFIX[inst.region] || 'APS3';
        const key = `${prefix}:${inst.instanceType.toLowerCase()}`;
        const list = groupInstances.get(key) || [];
        list.push(inst);
        groupInstances.set(key, list);
      }

      // Compute per-instance EBS + IPv4 weight to distribute EC2 - Other
      const ebsWeights = raw.ec2Instances.map(inst => {
        const typeLower = inst.instanceType.toLowerCase();
        const diskWeight =
          typeLower.includes('xlarge')
            ? 2.2
            : typeLower.includes('large')
            ? 1.5
            : typeLower.includes('medium')
            ? 1.15
            : typeLower.includes('small')
            ? 0.9
            : 0.65;
        const ipWeight = inst.publicIp ? (inst.state === 'running' ? 0.85 : 0.45) : 0;
        return diskWeight + ipWeight;
      });
      const totalEbsWeight = ebsWeights.reduce((acc, w) => acc + w, 0) || 1;

      const enrichedEc2: Ec2InstanceInventoryItem[] = raw.ec2Instances.map((inst, idx) => {
        const typeLower = inst.instanceType.toLowerCase();
        const hourlyRate = EC2_ON_DEMAND_HOURLY_USD[typeLower] ?? 0.0416;
        const prefix = REGION_USAGE_PREFIX[inst.region] || 'APS3';
        const groupKey = `${prefix}:${typeLower}`;
        const peers = groupInstances.get(groupKey) || [inst];

        // Check direct tag match first
        const candidateNames = [
          inst.name,
          ...Object.values(inst.tags || {})
        ].map(s => s.toLowerCase());

        let directTagCompute: number | undefined;
        for (const cand of candidateNames) {
          if (tagComputeCostMap.has(cand)) {
            directTagCompute = tagComputeCostMap.get(cand);
            break;
          }
        }

        let computeCost = 0;
        const groupBoxUsageCost =
          boxUsageByRegionAndType.get(groupKey) ?? boxUsageByType.get(typeLower);

        if (directTagCompute !== undefined) {
          computeCost = directTagCompute;
        } else if (groupBoxUsageCost !== undefined && groupBoxUsageCost > 0) {
          const runningPeers = peers.filter(p => p.state === 'running');
          if (inst.state === 'running' && runningPeers.length > 0) {
            // Subtract any tagged peers from the group pool first
            let taggedPeersSum = 0;
            let untaggedRunningCount = 0;
            for (const p of runningPeers) {
              const pCands = [p.name, ...Object.values(p.tags || {})].map(s => s.toLowerCase());
              const matched = pCands.map(c => tagComputeCostMap.get(c)).find(v => v !== undefined);
              if (matched !== undefined) {
                taggedPeersSum += matched;
              } else {
                untaggedRunningCount++;
              }
            }
            const remainingPool = Math.max(0, groupBoxUsageCost - taggedPeersSum);
            computeCost =
              untaggedRunningCount > 0
                ? remainingPool / untaggedRunningCount
                : groupBoxUsageCost / runningPeers.length;
          } else if (runningPeers.length === 0) {
            // Instance is currently stopped, but BoxUsage exists for this exact instance type in this region!
            // (e.g. g4dn.xlarge or i4i.xlarge that ran earlier in the month before being stopped)
            computeCost = groupBoxUsageCost / peers.length;
          }
        } else if (inst.state === 'running') {
          // Proportional fallback when switching to historical months where serviceDetail wasn't cached per usageType
          // weight only: the department engine scales estimates to the real EC2 bill
          computeCost = hourlyRate * 24 * Math.max(1, elapsedDays);
        }

        // Scale computeCost proportionally if viewing a historical month where ec2Detail was fallback
        if (ec2ComputeTotal > 0 && boxUsageByType.size > 0) {
          const detailSum = Array.from(boxUsageByType.values()).reduce((a, b) => a + b, 0);
          if (detailSum > 0 && Math.abs(detailSum - ec2ComputeTotal) > 25) {
            computeCost = computeCost * (ec2ComputeTotal / detailSum);
          }
        }

        const storageAndIpCost = round2((ebsWeights[idx] / totalEbsWeight) * ec2OtherTotal);
        computeCost = round2(computeCost);
        const currentMonthCost = round2(computeCost + storageAndIpCost);

        // Full 30-day (730 hr) monthly run-rate at current state
        const monthlyEbsAndIp = round2(
          (typeLower.includes('xlarge') ? 8.0 : typeLower.includes('large') ? 4.8 : 2.4) +
            (inst.publicIp ? 3.65 : 0)
        );
        const estimatedMonthlyCost =
          inst.state === 'running'
            ? round2(hourlyRate * 730 + monthlyEbsAndIp)
            : monthlyEbsAndIp;

        let costBreakdown = '';
        if (inst.state === 'running') {
          costBreakdown = `Compute: $${computeCost.toFixed(2)} + EBS/IPv4: $${storageAndIpCost.toFixed(2)}`;
        } else if (computeCost > 0) {
          costBreakdown = `Ran earlier: $${computeCost.toFixed(2)} + Stopped EBS/IP: $${storageAndIpCost.toFixed(2)}`;
        } else {
          costBreakdown = `Stopped ($0 compute) • EBS Disk only: $${storageAndIpCost.toFixed(2)}`;
        }

        return {
          ...inst,
          hourlyRate,
          computeCost,
          storageAndIpCost,
          currentMonthCost,
          estimatedMonthlyCost,
          costBreakdown
        };
      });

      // 3. Enrich S3 Buckets with per-bucket billing reconciled to actual S3 monthly total
      // v3.2.1: when CloudWatch bucket sizes are available, buckets are weighted by stored GB x the
      // storage-class price; otherwise by the old name-based profile
      const S3_PRICE_PER_GB: Record<string, number> = {
        StandardStorage: 0.025, IntelligentTieringFAStorage: 0.025, ReducedRedundancyStorage: 0.025,
        IntelligentTieringIAStorage: 0.0138, IntelligentTieringAAStorage: 0.005, IntelligentTieringAIAStorage: 0.005,
        IntelligentTieringDAAStorage: 0.002, StandardIAStorage: 0.019, OneZoneIAStorage: 0.0152,
        GlacierInstantRetrievalStorage: 0.005, GlacierStorage: 0.0045, DeepArchiveStorage: 0.002
      };
      const STORAGE_LABEL: Record<string, string> = {
        StandardStorage: 'Standard', StandardIAStorage: 'Standard-IA', OneZoneIAStorage: 'One Zone-IA',
        GlacierInstantRetrievalStorage: 'Glacier Instant Retrieval', GlacierStorage: 'Glacier Flexible Retrieval',
        DeepArchiveStorage: 'Glacier Deep Archive', IntelligentTieringFAStorage: 'Intelligent-Tiering'
      };
      const hasSizes = raw.s3Buckets.some(b => b.sizeBytesByStorageType && Object.keys(b.sizeBytesByStorageType).length);
      const bucketProfiles = raw.s3Buckets.map(b => {
        const profile = classifyS3BucketProfile(b.name);
        if (!hasSizes) return { bucket: b, profile, weight: profile.weight, gb: undefined as number | undefined, label: profile.storageClass, breakdown: profile.costBreakdown };
        const sizes = Object.entries(b.sizeBytesByStorageType || {});
        const gbOf = (bytes: number) => bytes / 1024 ** 3;
        const weight = sizes.reduce((a, [t, bytes]) => a + gbOf(bytes) * (S3_PRICE_PER_GB[t] ?? 0.02), 0);
        const gb = sizes.reduce((a, [, bytes]) => a + gbOf(bytes), 0);
        const main = sizes.sort((x, y) => y[1] - x[1])[0];
        return {
          bucket: b,
          profile,
          weight: weight > 0 ? weight : 0.00001,
          gb,
          label: main ? STORAGE_LABEL[main[0]] || main[0] : 'Empty / no size data',
          breakdown: sizes.length
            ? sizes.map(([t, bytes]) => `${gbOf(bytes).toFixed(1)} GB ${STORAGE_LABEL[t] || t}`).join(' + ') + ' (CloudWatch BucketSizeBytes)'
            : 'No stored data reported by CloudWatch'
        };
      });
      const totalBucketWeight = bucketProfiles.reduce((acc, item) => acc + item.weight, 0) || 1;

      // Full-month projection factor (if current month-to-date, ~2.4x; if closed month, 1.0x)
      const s3ProjectionFactor = isCurrentMtd ? daysInMonthNow / Math.max(1, elapsedDays) : 1.0;

      const s3Shares = s3Total > 0 ? largestRemainderCents(s3Total, bucketProfiles.map(p => p.weight / totalBucketWeight)) : bucketProfiles.map(() => 0);
      const enrichedS3: S3BucketInventoryItem[] = bucketProfiles.map((item, index) => {
        const rawBucketCost = s3Shares[index];
        const percentOfS3Total = s3Total > 0 ? round2((rawBucketCost / s3Total) * 100) : 0;
        const estimatedMonthlyCost = round2(rawBucketCost * s3ProjectionFactor);
        const estimatedSizeGb = item.gb !== undefined ? round2(item.gb) : round2(Math.max(0.1, rawBucketCost * item.profile.gbPerDollarFactor));
        return {
          ...item.bucket,
          region: item.bucket.region,
          currentMonthCost: rawBucketCost,
          estimatedMonthlyCost,
          percentOfS3Total,
          estimatedSizeGb,
          storageClass: item.label,
          costBreakdown: item.breakdown
        };
      });

      const totalEc2CurrentMonthCost = round2(
        enrichedEc2.reduce((sum, i) => sum + (i.currentMonthCost || 0), 0)
      );
      const totalEc2EstimatedMonthlyCost = round2(
        enrichedEc2.reduce((sum, i) => sum + (i.estimatedMonthlyCost || 0), 0)
      );
      const totalS3CurrentMonthCost = round2(
        enrichedS3.reduce((sum, b) => sum + (b.currentMonthCost || 0), 0)
      );
      const totalS3EstimatedMonthlyCost = round2(
        enrichedS3.reduce((sum, b) => sum + (b.estimatedMonthlyCost || 0), 0)
      );

      return {
        ...raw,
        billingPeriod: month || 'current',
        totalEc2CurrentMonthCost,
        totalEc2EstimatedMonthlyCost,
        totalS3CurrentMonthCost,
        totalS3EstimatedMonthlyCost,
        ec2Instances: enrichedEc2,
        s3Buckets: enrichedS3
      };
    } catch (err: any) {
      console.warn('[INVENTORY] Cost enrichment fallback:', err.message);
      return raw;
    }
  }

  public static async getCloudTrailActivity(limit = 60): Promise<{
    events: CloudTrailActivityItem[];
    topUsers: { username: string; count: number }[];
    topActions: { action: string; count: number }[];
  }> {
    const safeLimit = Math.min(200, Math.max(1, limit));

    if (isDemoModeEnabled()) {
      const mock = this.getMockCloudTrailActivity();
      return { ...mock, events: mock.events.slice(0, safeLimit) };
    }

    const auth = await CostExplorerService.getAuthStatus();
    const cacheKey = `cloudtrail_activity_${auth.accountId || 'unknown'}_${safeLimit}`;
    const cached = globalCache.get<any>(cacheKey, 5 * 60 * 1000); // 5 min TTL
    if (cached) return cached;

    if (auth.isDemoMode || !auth.isAuthenticated) {
      const stale = globalCache.getStale<any>(cacheKey);
      return stale || this.getMockCloudTrailActivity();
    }

    try {
      const ctRegion = auth.region || 'ap-south-1';
      const ctClient = getCloudTrailClient(ctRegion);
      // CloudTrail LookupEvents accepts MaxResults 1..50. Asking for more (the page asks for 60 by
      // default) was rejected by AWS with a ValidationException, so the Activity page always failed
      // on live accounts. Page through NextToken until the requested number of events is reached.
      const rawEvents: CtEvent[] = [];
      let nextToken: string | undefined;
      for (let page = 0; page < 4 && rawEvents.length < safeLimit; page++) {
        const ctRes = await executeSafeReadOnlyOperation('LookupEvents', async () => {
          return await ctClient.send(
            new LookupEventsCommand({ MaxResults: Math.min(50, safeLimit - rawEvents.length), NextToken: nextToken })
          );
        });
        rawEvents.push(...(ctRes.Events || []));
        nextToken = ctRes.NextToken;
        if (!nextToken) break;
      }

      const events: CloudTrailActivityItem[] = rawEvents.slice(0, safeLimit).map(ev => {
        return {
          eventId: ev.EventId || String(Math.random()),
          eventTime: ev.EventTime ? new Date(ev.EventTime).toISOString() : new Date().toISOString(),
          eventName: ev.EventName || 'Unknown',
          username: ev.Username || 'system / aws-service',
          region: ctRegion,
          resourceName: ev.Resources?.[0]?.ResourceName,
          resourceType: ev.Resources?.[0]?.ResourceType
        };
      });

      const userCounts = new Map<string, number>();
      const actionCounts = new Map<string, number>();

      for (const ev of events) {
        userCounts.set(ev.username, (userCounts.get(ev.username) || 0) + 1);
        actionCounts.set(ev.eventName, (actionCounts.get(ev.eventName) || 0) + 1);
      }

      const topUsers = Array.from(userCounts.entries())
        .map(([username, count]) => ({ username, count }))
        .sort((a, b) => b.count - a.count);

      const topActions = Array.from(actionCounts.entries())
        .map(([action, count]) => ({ action, count }))
        .sort((a, b) => b.count - a.count);

      const result = { events, topUsers, topActions };
      globalCache.set(cacheKey, result);
      return result;
    } catch (err: any) {
      console.warn('[CLOUDTRAIL] Activity lookup failed:', err.message);
      const stale = globalCache.getStale<any>(cacheKey);
      if (stale) return stale;
      throw new LiveDataUnavailableError('CloudTrail activity');
    }
  }

  private static getMockInventory(month?: string): ResourceInventorySummary {
    const ec2Instances: Ec2InstanceInventoryItem[] = [
      {
        instanceId: 'i-0a1b2c3d4e5f60001',
        name: 'prod-core-api-server-01',
        instanceType: 't3.large',
        state: 'running',
        region: 'ap-south-1',
        regionName: 'Asia Pacific (Mumbai)',
        privateIp: '10.0.12.19',
        publicIp: '203.0.113.50',
        tags: { Environment: 'production', Project: 'core-platform', Owner: 'devops' },
        hourlyRate: 0.0832,
        computeCost: 48.2,
        storageAndIpCost: 6.4,
        currentMonthCost: 54.6,
        estimatedMonthlyCost: 69.19,
        costBreakdown: 'Compute: $48.20 + EBS/IPv4: $6.40'
      },
      {
        instanceId: 'i-0a1b2c3d4e5f60002',
        name: 'prod-web-backend-v3',
        instanceType: 't3.medium',
        state: 'running',
        region: 'ap-south-1',
        regionName: 'Asia Pacific (Mumbai)',
        privateIp: '10.0.14.120',
        tags: { Environment: 'production', Project: 'customer-portal' },
        hourlyRate: 0.0416,
        computeCost: 34.1,
        storageAndIpCost: 4.2,
        currentMonthCost: 38.3,
        estimatedMonthlyCost: 32.77,
        costBreakdown: 'Compute: $34.10 + EBS/IPv4: $4.20'
      },
      {
        instanceId: 'i-0a1b2c3d4e5f60003',
        name: 'staging-gpu-ai-worker',
        instanceType: 'g4dn.xlarge',
        state: 'stopped',
        region: 'ap-south-1',
        regionName: 'Asia Pacific (Mumbai)',
        privateIp: '10.0.15.212',
        tags: { Environment: 'staging', Project: 'ai-inference-gpu' },
        hourlyRate: 0.526,
        computeCost: 8.5,
        storageAndIpCost: 3.8,
        currentMonthCost: 12.3,
        estimatedMonthlyCost: 8.0,
        costBreakdown: 'Ran earlier: $8.50 + Stopped EBS/IP: $3.80'
      },
      {
        instanceId: 'i-0a1b2c3d4e5f60004',
        name: 'us-west-edge-worker',
        instanceType: 't3.micro',
        state: 'running',
        region: 'us-west-2',
        regionName: 'US West (Oregon)',
        privateIp: '10.1.47.183',
        tags: { Environment: 'production', Owner: 'devops' },
        hourlyRate: 0.0104,
        computeCost: 5.4,
        storageAndIpCost: 1.8,
        currentMonthCost: 7.2,
        estimatedMonthlyCost: 9.99,
        costBreakdown: 'Compute: $5.40 + EBS/IPv4: $1.80'
      },
      {
        instanceId: 'i-0a1b2c3d4e5f60005',
        name: 'eu-central-api-gateway',
        instanceType: 't3.medium',
        state: 'running',
        region: 'eu-central-1',
        regionName: 'Europe (Frankfurt)',
        privateIp: '10.2.18.91',
        publicIp: '18.197.40.12',
        tags: { Environment: 'production', Project: 'core-platform' },
        hourlyRate: 0.0416,
        computeCost: 28.5,
        storageAndIpCost: 4.5,
        currentMonthCost: 33.0,
        estimatedMonthlyCost: 34.0,
        costBreakdown: 'Compute: $28.50 + EBS/IPv4: $4.50'
      },
      {
        instanceId: 'i-0a1b2c3d4e5f60006',
        name: 'us-east-analytics-node',
        instanceType: 'm5.large',
        state: 'running',
        region: 'us-east-1',
        regionName: 'US East (N. Virginia)',
        privateIp: '10.3.50.22',
        tags: { Environment: 'production', Project: 'ai-inference-gpu' },
        hourlyRate: 0.096,
        computeCost: 38.0,
        storageAndIpCost: 5.2,
        currentMonthCost: 43.2,
        estimatedMonthlyCost: 74.8,
        costBreakdown: 'Compute: $38.00 + EBS: $5.20'
      }
    ];

    const s3Buckets: S3BucketInventoryItem[] = [
      {
        name: 'company-backup-archives-prod',
        creationDate: '2024-03-12T10:00:00Z',
        region: 'ap-south-1',
        currentMonthCost: 28.45,
        estimatedMonthlyCost: 68.28,
        percentOfS3Total: 34.2,
        estimatedSizeGb: 1180.5,
        storageClass: 'S3 Standard (High-Volume Data)',
        costBreakdown: 'S3 Standard GB-Month + Data Transfer Out (Egress)'
      },
      {
        name: 'core-application-assets-prod',
        creationDate: '2024-06-15T08:30:00Z',
        region: 'ap-south-1',
        currentMonthCost: 19.12,
        estimatedMonthlyCost: 45.89,
        percentOfS3Total: 23.0,
        estimatedSizeGb: 688.3,
        storageClass: 'S3 Standard (Web & Artifact Delivery)',
        costBreakdown: 'Standard Storage + Outbound Download Egress & GETs'
      },
      {
        name: 'ml-training-datasets-archive',
        creationDate: '2025-01-20T14:15:00Z',
        region: 'us-west-2',
        currentMonthCost: 10.27,
        estimatedMonthlyCost: 24.65,
        percentOfS3Total: 12.3,
        estimatedSizeGb: 1899.9,
        storageClass: 'Glacier Deep Archive + Standard',
        costBreakdown: 'Deep Archive Storage + Staging & PUT/GET Requests'
      },
      {
        name: 'eu-compliance-audit-logs',
        creationDate: '2024-08-10T09:00:00Z',
        region: 'eu-central-1',
        currentMonthCost: 14.50,
        estimatedMonthlyCost: 34.80,
        percentOfS3Total: 17.4,
        estimatedSizeGb: 630.0,
        storageClass: 'S3 Standard-Infrequent Access',
        costBreakdown: 'Infrequent Access Storage + Archive Lifecycle'
      },
      {
        name: 'us-east-customer-uploads',
        creationDate: '2024-11-05T12:00:00Z',
        region: 'us-east-1',
        currentMonthCost: 10.85,
        estimatedMonthlyCost: 26.04,
        percentOfS3Total: 13.1,
        estimatedSizeGb: 471.7,
        storageClass: 'S3 Standard',
        costBreakdown: 'Standard Object Storage + Upload / Download Egress'
      }
    ];

    const rdsInstances: RdsInstanceInventoryItem[] = [
      {
        dbInstanceIdentifier: 'prod-core-postgres-db1',
        engine: 'postgres',
        dbInstanceClass: 'db.r6g.large',
        status: 'available',
        allocatedStorageGb: 250,
        region: 'ap-south-1',
        multiAz: true,
        endpoint: 'prod-core-postgres-db1.cluster-ap-south-1.rds.amazonaws.com',
        currentMonthCost: 182.4,
        estimatedMonthlyCost: 245.0
      },
      {
        dbInstanceIdentifier: 'staging-analytics-mysql',
        engine: 'mysql',
        dbInstanceClass: 'db.t4g.medium',
        status: 'stopped',
        allocatedStorageGb: 100,
        region: 'us-east-1',
        multiAz: false,
        endpoint: 'staging-analytics-mysql.us-east-1.rds.amazonaws.com',
        currentMonthCost: 11.5,
        estimatedMonthlyCost: 11.5
      },
      {
        dbInstanceIdentifier: 'eu-orders-aurora-cluster',
        engine: 'aurora-postgresql',
        dbInstanceClass: 'db.r6g.xlarge',
        status: 'available',
        allocatedStorageGb: 300,
        region: 'eu-central-1',
        multiAz: true,
        endpoint: 'eu-orders.cluster-eu-central-1.rds.amazonaws.com',
        currentMonthCost: 78.5,
        estimatedMonthlyCost: 110.0
      }
    ];

    // v3.2: scale sample resource costs so they explain ~92% of the matching sample service totals
    // (the rest shows as "not attributed", just like real accounts with deleted resources).
    const demoServices = DemoLedger.services();
    const svcTotal = (re: RegExp) => demoServices.filter(x => re.test(x.serviceName)).reduce((a, x) => a + x.currentMonth, 0);
    const scaleTo = <T extends { currentMonthCost?: number; estimatedMonthlyCost?: number; computeCost?: number; storageAndIpCost?: number }>(items: T[], target: number) => {
      const sum = items.reduce((a, x) => a + (x.currentMonthCost || 0), 0);
      if (sum <= 0) return;
      const f = (target * 0.92) / sum;
      for (const x of items) {
        if (typeof x.currentMonthCost === 'number') x.currentMonthCost = round2(x.currentMonthCost * f);
        if (typeof x.estimatedMonthlyCost === 'number') x.estimatedMonthlyCost = round2(x.estimatedMonthlyCost * f);
        if (typeof x.computeCost === 'number') x.computeCost = round2(x.computeCost * f);
        if (typeof x.storageAndIpCost === 'number') x.storageAndIpCost = round2(x.storageAndIpCost * f);
      }
    };
    scaleTo(ec2Instances, svcTotal(/elastic compute cloud - compute/i));
    scaleTo(rdsInstances, svcTotal(/relational database/i));
    scaleTo(s3Buckets, svcTotal(/simple storage service/i));

    const runningEc2 = ec2Instances.filter(i => i.state === 'running').length;
    const stoppedEc2 = ec2Instances.filter(i => i.state === 'stopped').length;
    const totalEc2Cost = ec2Instances.reduce((sum, i) => sum + (i.currentMonthCost || 0), 0);
    const totalS3Cost = s3Buckets.reduce((sum, b) => sum + (b.currentMonthCost || 0), 0);

    return {
      scannedAt: new Date().toISOString(),
      billingPeriod: month || 'current',
      totalEc2Instances: ec2Instances.length,
      runningEc2Instances: runningEc2,
      stoppedEc2Instances: stoppedEc2,
      totalS3Buckets: s3Buckets.length,
      totalRdsDatabases: rdsInstances.length,
      totalEc2CurrentMonthCost: round2(totalEc2Cost),
      totalEc2EstimatedMonthlyCost: round2(totalEc2Cost * 1.3),
      totalS3CurrentMonthCost: round2(totalS3Cost),
      totalS3EstimatedMonthlyCost: round2(totalS3Cost * 2.4),
      activeRegions: ['ap-south-1', 'us-west-2', 'us-east-1', 'eu-central-1'],
      ec2Instances,
      s3Buckets,
      rdsInstances
    };
  }

  private static getMockCloudTrailActivity() {
    return {
      events: [
        {
          eventId: '1',
          eventTime: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
          eventName: 'DescribeInstances',
          username: 'finops-scheduler-automation',
          region: 'ap-south-1'
        },
        {
          eventId: '2',
          eventTime: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
          eventName: 'GetCostAndUsage',
          username: 'cloud-admin@example.com',
          region: 'ap-south-1'
        }
      ],
      topUsers: [
        { username: 'finops-scheduler-automation', count: 42 },
        { username: 'cloud-admin@example.com', count: 18 }
      ],
      topActions: [
        { action: 'DescribeInstances', count: 52 },
        { action: 'GetCostAndUsage', count: 8 }
      ]
    };
  }
}
