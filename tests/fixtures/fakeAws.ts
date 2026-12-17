/**
 * Fake AWS account for tests and the live-mode UI sweep: one ledger of billing rows drives fake
 * Cost Explorer, STS, EC2, RDS, S3, CloudTrail and Invoicing APIs (via aws-sdk-client-mock).
 */
import { mockClient } from 'aws-sdk-client-mock';
import { CostExplorerClient, GetCostAndUsageCommand, GetTagsCommand } from '@aws-sdk/client-cost-explorer';
import { STSClient, GetCallerIdentityCommand, AssumeRoleCommand } from '@aws-sdk/client-sts';
import { EC2Client, DescribeInstancesCommand, DescribeVolumesCommand, DescribeAddressesCommand } from '@aws-sdk/client-ec2';
import { CloudWatchClient, ListMetricsCommand, GetMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import { RDSClient, DescribeDBInstancesCommand } from '@aws-sdk/client-rds';
import { S3Client, ListBucketsCommand, GetBucketTaggingCommand, GetBucketLocationCommand } from '@aws-sdk/client-s3';
import { CloudTrailClient, LookupEventsCommand } from '@aws-sdk/client-cloudtrail';
import { InvoicingClient, ListInvoiceSummariesCommand } from '@aws-sdk/client-invoicing';

export type Row = { date: string; service: string; region: string; account: string; recordType: string; project: string; usageType: string; amount: number; tags?: Record<string, string> };

export const ACCOUNT = '111122223333';
export const r2 = (n: number) => Math.round(n * 100) / 100;

// ---- the ledger ------------------------------------------------------------------------------
function buildLedger(): Row[] {
  const rows: Row[] = [];
  const add = (date: string, service: string, region: string, account: string, recordType: string, project: string, usageType: string, amount: number, tags?: Record<string, string>) =>
    rows.push({ date, service, region, account, recordType, project, usageType, amount, ...(tags ? { tags } : {}) });
  const months: [number, number, number][] = [
    [2026, 9, 31], // October 2026 (closed, full month)
    [2026, 10, 10] // November 2026, completed days 1..10 (today is the 11th)
  ];
  for (const [y, m, days] of months) {
    for (let d = 1; d <= days; d++) {
      const date = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      add(date, 'Amazon Elastic Compute Cloud - Compute', 'ap-south-1', ACCOUNT, 'Usage', 'portal', 'APS3-BoxUsage:t3.large', 12.34);
      add(date, 'Amazon Elastic Compute Cloud - Compute', 'us-east-1', '444455556666', 'Usage', 'ml', 'BoxUsage:g5.xlarge', 20.01);
      // the jump box carries a per-resource tag (Corporate=jump-box): its cost is exact
      add(date, 'Amazon Elastic Compute Cloud - Compute', 'ap-south-1', ACCOUNT, 'Usage', '', 'APS3-BoxUsage:t3.micro', 0.75, { Corporate: 'jump-box' });
      add(date, 'Amazon Elastic Compute Cloud - Compute', 'ap-south-1', ACCOUNT, 'Usage', '', 'APS3-DataTransfer-Out-Bytes', 0.2);
      add(date, 'EC2 - Other', 'ap-south-1', ACCOUNT, 'Usage', '', 'APS3-EBS:VolumeUsage.gp3', 0.4);
      // the portal's data volume is tagged Corporate=portal-web_EBS (exact)
      add(date, 'EC2 - Other', 'ap-south-1', ACCOUNT, 'Usage', '', 'APS3-EBS:VolumeUsage.gp3', 0.25, { Corporate: 'portal-web_EBS' });
      add(date, 'Amazon Relational Database Service', 'ap-south-1', ACCOUNT, 'Usage', 'portal', 'APS3-InstanceUsage:db.t3.medium', 3.33);
      add(date, 'Amazon Simple Storage Service', 'ap-south-1', ACCOUNT, 'Usage', 'ml', 'APS3-TimedStorage-ByteHrs', 1.07, { Corporate: 'ml-datasets' });
      add(date, 'Amazon Simple Storage Service', 'ap-south-1', ACCOUNT, 'Usage', '', 'APS3-TimedStorage-ByteHrs', 0.5);
      add(date, 'Amazon Virtual Private Cloud', 'ap-south-1', ACCOUNT, 'Usage', '', 'APS3-PublicIPv4:InUseAddress', 0.48);
      add(date, 'AWS Cost Explorer', 'global', ACCOUNT, 'Usage', '', 'APIRequest', 0.11);
      add(date, 'Amazon CloudWatch', 'ap-south-1', ACCOUNT, 'Usage', '', 'APS3-CW:Requests', 0.29);
      add(date, 'AWS Lambda', 'eu-west-1', '444455556666', 'Usage', 'ml', 'EU-Lambda-GB-Second', 0.1);
      // an untagged machine in the linked account with no listed instance (terminated / not linked)
      add(date, 'Amazon Elastic Compute Cloud - Compute', 'eu-north-1', '444455556666', 'Usage', '', 'EUN1-BoxUsage:t3.xlarge', 0.85);
      // v3.2.6: a sub-cent daily charge (like S3 requests on the live account). Day and region totals
      // must still add up to the bill to the cent.
      add(date, 'Amazon Simple Queue Service', 'ap-south-1', ACCOUNT, 'Usage', '', 'APS3-Requests-Tier1', 0.004);
    }
    const first = `${y}-${String(m + 1).padStart(2, '0')}-01`;
    // promotional credit applied to EC2, a refund, an EDP discount and 18% GST on the net
    add(first, 'Amazon Elastic Compute Cloud - Compute', 'us-east-1', '444455556666', 'Credit', '', 'Credit', -50.0);
    add(first, 'Amazon Simple Storage Service', 'ap-south-1', ACCOUNT, 'Refund', '', 'Refund', -2.5);
    // a credit larger than the service's usage: Lambda's net is negative (and so is eu-west-1's)
    add(first, 'AWS Lambda', 'eu-west-1', '444455556666', 'Credit', '', 'Credit', -5.0);
    add(first, 'Amazon Relational Database Service', 'ap-south-1', ACCOUNT, 'EdpDiscount', '', 'EdpDiscount', -1.2);
    const net = rows.filter(r => r.date.startsWith(first.slice(0, 7))).reduce((a, r) => a + r.amount, 0);
    add(first, 'Tax', 'NoRegion', ACCOUNT, 'Tax', '', 'Tax', r2(net * 0.18));
  }
  return rows;
}

export const LEDGER = buildLedger();
export const inRange = (r: Row, start: string, end: string) => r.date >= start && r.date < end;
export const sumWhere = (start: string, end: string, pred: (r: Row) => boolean = () => true) =>
  r2(LEDGER.filter(r => inRange(r, start, end) && pred(r)).reduce((a, r) => a + r.amount, 0));

// ---- fake Cost Explorer ------------------------------------------------------------------------
function keyOf(r: Row, g: { Type: string; Key: string }): string {
  if (g.Type === 'TAG') return `${g.Key}$${g.Key === 'Project' ? r.project : r.tags?.[g.Key] || ''}`;
  switch (g.Key) {
    case 'SERVICE': return r.service;
    case 'REGION': return r.region;
    case 'LINKED_ACCOUNT': return r.account;
    case 'RECORD_TYPE': return r.recordType;
    case 'USAGE_TYPE': return r.usageType;
    case 'OPERATION': return 'RunInstances';
    default: return 'Unknown';
  }
}

function fakeGetCostAndUsage(input: any) {
  const { Start, End } = input.TimePeriod;
  let rows = LEDGER.filter(r => inRange(r, Start, End));
  const f = input.Filter?.Dimensions;
  if (f) rows = rows.filter(r => f.Values.includes(keyOf(r, { Type: 'DIMENSION', Key: f.Key })));
  const periods: { start: string; end: string }[] = [];
  if (input.Granularity === 'DAILY') {
    for (let t = Date.parse(Start); t < Date.parse(End); t += 86_400_000) {
      const s = new Date(t).toISOString().slice(0, 10);
      periods.push({ start: s, end: new Date(t + 86_400_000).toISOString().slice(0, 10) });
    }
  } else {
    let cur = new Date(Start + 'T00:00:00Z');
    while (cur.toISOString().slice(0, 10) < End) {
      const next = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 1));
      const e = next.toISOString().slice(0, 10) < End ? next.toISOString().slice(0, 10) : End;
      periods.push({ start: cur.toISOString().slice(0, 10), end: e });
      cur = next;
    }
  }
  const groupBy: { Type: string; Key: string }[] = input.GroupBy || [];
  const all = periods.map(p => {
    const pr = rows.filter(r => inRange(r, p.start, p.end));
    if (groupBy.length === 0) {
      return { TimePeriod: { Start: p.start, End: p.end }, Total: { UnblendedCost: { Amount: String(pr.reduce((a, r) => a + r.amount, 0)), Unit: 'USD' } }, Groups: [] };
    }
    const m = new Map<string, number>();
    const q = new Map<string, number>();
    for (const r of pr) {
      const k = groupBy.map(g => keyOf(r, g)).join('||');
      m.set(k, (m.get(k) || 0) + r.amount);
      // one instance-hour row per day per BoxUsage line: 24 hours
      if (r.recordType === 'Usage' && /BoxUsage/.test(r.usageType)) q.set(k, (q.get(k) || 0) + 24);
    }
    return {
      TimePeriod: { Start: p.start, End: p.end },
      Groups: Array.from(m.entries()).map(([k, v]) => ({
        Keys: k.split('||'),
        Metrics: { UnblendedCost: { Amount: v.toFixed(10), Unit: 'USD' }, UsageQuantity: { Amount: String(q.get(k) || 0), Unit: 'Hrs' } }
      }))
    };
  });
  // force pagination: at most 5 groups per page (CE pages across groups)
  const page = Number(input.NextPageToken || 0);
  const flat = all.flatMap((p, pi) => (p.Groups.length ? p.Groups.map(g => ({ pi, g })) : [{ pi, g: null as any }]));
  const slice = flat.slice(page * 5, page * 5 + 5);
  const byPeriod = new Map<number, any>();
  for (const { pi, g } of slice) {
    if (!byPeriod.has(pi)) byPeriod.set(pi, { ...all[pi], Groups: [] });
    if (g) byPeriod.get(pi).Groups.push(g);
  }
  return {
    ResultsByTime: Array.from(byPeriod.values()),
    ...(page * 5 + 5 < flat.length ? { NextPageToken: String(page + 1) } : {})
  };
}

// ---- fake official invoice ------------------------------------------------------------------
let invoiceDelta = 0;
export function setInvoiceDelta(v: number) {
  invoiceDelta = v;
} // set to non-zero to simulate an invoice that differs from Cost Explorer
function fakeInvoices(input: any) {
  const { Month, Year } = input.Filter.BillingPeriod;
  const start = `${Year}-${String(Month).padStart(2, '0')}-01`;
  const end = new Date(Date.UTC(Year, Month, 1)).toISOString().slice(0, 10);
  if (start >= '2026-11-01') return { InvoiceSummaries: [] };
  const tax = sumWhere(start, end, r => r.recordType === 'Tax');
  const total = r2(sumWhere(start, end) + invoiceDelta);
  return {
    InvoiceSummaries: [
      {
        AccountId: ACCOUNT,
        InvoiceId: 'IN-2026-10-0001',
        InvoiceType: 'INVOICE',
        Entity: { BillingEntity: 'AWS', InvoicingEntity: 'Amazon Web Services India Private Limited' },
        IssuedDate: new Date('2026-11-02T00:00:00Z'),
        BillingPeriod: { Month, Year },
        BaseCurrencyAmount: { CurrencyCode: 'USD', TotalAmount: total.toFixed(2), TotalAmountBeforeTax: r2(total - tax).toFixed(2), AmountBreakdown: { Taxes: { TotalAmount: tax.toFixed(2) } } },
        PaymentCurrencyAmount: { CurrencyCode: 'INR', TotalAmount: r2(total * 84.25).toFixed(2), CurrencyExchangeDetails: { SourceCurrencyCode: 'USD', TargetCurrencyCode: 'INR', Rate: '84.25' } }
      },
      { AccountId: ACCOUNT, InvoiceId: 'RCPT-1', InvoiceType: 'PAYMENT_RECEIPT', BaseCurrencyAmount: { CurrencyCode: 'USD', TotalAmount: '999' } }
    ]
  };
}

// ---- fake inventory (mirrors a real account: some resources tagged, some not, one stopped) ----
type FakeInstance = { InstanceId: string; InstanceType: string; State: string; PublicIp?: string; Tags: { Key: string; Value: string }[] };
export const LINKED_ACCOUNT = '444455556666';
export const LINKED_ROLE_ARN = `arn:aws:iam::${LINKED_ACCOUNT}:role/CostLensReadOnly`;
/** Instances in the connected account, by region */
export const FAKE_INSTANCES: Record<string, FakeInstance[]> = {
  'ap-south-1': [
    { InstanceId: 'i-portal0001', InstanceType: 't3.large', State: 'running', PublicIp: '13.0.0.1', Tags: [{ Key: 'Name', Value: 'portal-web' }, { Key: 'Project', Value: 'portal' }] },
    { InstanceId: 'i-misc00002', InstanceType: 't3.micro', State: 'running', PublicIp: '13.0.0.2', Tags: [{ Key: 'Name', Value: 'jump-box' }, { Key: 'DU1', Value: 'jump' }, { Key: 'Corporate', Value: 'jump-box' }] },
    { InstanceId: 'i-stopped003', InstanceType: 't3.small', State: 'stopped', Tags: [{ Key: 'Name', Value: 'old-builder' }] }
  ]
};
/** Instances in the linked account (reachable only through the linked role) */
export const LINKED_INSTANCES: Record<string, FakeInstance[]> = {
  'us-east-1': [
    { InstanceId: 'i-mlgpu0004', InstanceType: 'g5.xlarge', State: 'running', Tags: [{ Key: 'Name', Value: 'ml-trainer' }, { Key: 'Project', Value: 'ml' }] }
  ]
};
let linkedRoleAllowed = true;
let s3Failing = false;
export function setS3Failing(v: boolean) {
  s3Failing = v;
}
export function setLinkedRoleAllowed(v: boolean) {
  linkedRoleAllowed = v;
}
export const FAKE_BUCKETS = ['ml-datasets', 'portal-assets', 'logs-archive'];
export const FAKE_VOLUMES = [
  { VolumeId: 'vol-portal', Size: 100, VolumeType: 'gp3', State: 'in-use', Attachments: [{ InstanceId: 'i-portal0001' }], Tags: [{ Key: 'Corporate', Value: 'portal-web_EBS' }] },
  { VolumeId: 'vol-misc', Size: 20, VolumeType: 'gp2', State: 'in-use', Attachments: [{ InstanceId: 'i-misc00002' }] },
  { VolumeId: 'vol-free', Size: 50, VolumeType: 'gp3', State: 'available', Attachments: [] }
];
const GB = 1024 ** 3;
export const FAKE_BUCKET_SIZES: Record<string, Record<string, number>> = {
  'ml-datasets': { StandardStorage: 100 * GB },
  'portal-assets': { StandardStorage: 10 * GB },
  'logs-archive': { DeepArchiveStorage: 500 * GB }
};

export const mocks = [
  mockClient(CostExplorerClient),
  mockClient(STSClient),
  mockClient(EC2Client),
  mockClient(RDSClient),
  mockClient(S3Client),
  mockClient(CloudTrailClient),
  mockClient(InvoicingClient),
  mockClient(CloudWatchClient)
];


export function installFakeAws() {
  process.env.AWS_ACCESS_KEY_ID = 'AKIAIOSFODNN7EXAMPLE';
  process.env.AWS_SECRET_ACCESS_KEY = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
  const [ce, sts, ec2, rds, s3, ct, inv, cw] = mocks;
  ce.on(GetCostAndUsageCommand).callsFake(fakeGetCostAndUsage);
  ce.on(GetTagsCommand).resolves({ Tags: ['Corporate', 'Project'] });
  s3.on(GetBucketLocationCommand).resolves({ LocationConstraint: 'ap-south-1' } as any);
  s3.on(GetBucketTaggingCommand).callsFake((input: any) => {
    if (input.Bucket === 'ml-datasets') return { TagSet: [{ Key: 'Corporate', Value: 'ml-datasets' }] };
    const e: any = new Error('none');
    e.name = 'NoSuchTagSet';
    throw e;
  });
  cw.on(ListMetricsCommand).callsFake(async (_i: any, getClient: any) => {
    const region = await getClient().config.region();
    if (region !== 'ap-south-1') return { Metrics: [] };
    return {
      Metrics: Object.entries(FAKE_BUCKET_SIZES).flatMap(([b, m]) =>
        Object.keys(m).map(t => ({ Namespace: 'AWS/S3', MetricName: 'BucketSizeBytes', Dimensions: [{ Name: 'BucketName', Value: b }, { Name: 'StorageType', Value: t }] }))
      )
    };
  });
  cw.on(GetMetricDataCommand).callsFake((input: any) => ({
    MetricDataResults: input.MetricDataQueries.map((q: any) => {
      const d = Object.fromEntries(q.MetricStat.Metric.Dimensions.map((x: any) => [x.Name, x.Value]));
      return { Id: q.Id, Values: [FAKE_BUCKET_SIZES[d.BucketName]?.[d.StorageType] ?? 0] };
    })
  }));
  sts.on(GetCallerIdentityCommand).callsFake(async (_i: any, getClient: any) => {
    const c = await getClient().config.credentials();
    return c.accessKeyId.startsWith('ASIALINKED')
      ? { Account: LINKED_ACCOUNT, Arn: `arn:aws:sts::${LINKED_ACCOUNT}:assumed-role/CostLensReadOnly/costlens-readonly` }
      : { Account: ACCOUNT, Arn: `arn:aws:iam::${ACCOUNT}:user/costlens` };
  });
  sts.on(AssumeRoleCommand).callsFake((input: any) => {
    if (!linkedRoleAllowed || input.RoleArn !== LINKED_ROLE_ARN) {
      const e: any = new Error('denied');
      e.name = 'AccessDenied';
      throw e;
    }
    return { Credentials: { AccessKeyId: 'ASIALINKED0000000001', SecretAccessKey: 'x'.repeat(40), SessionToken: 'tok', Expiration: new Date(Date.now() + 3600_000) } };
  });
  ec2.on(DescribeInstancesCommand).callsFake(async (_input: any, getClient: any) => {
    const region = await getClient().config.region();
    const creds = await getClient().config.credentials();
    const list = (creds.accessKeyId.startsWith('ASIALINKED') ? LINKED_INSTANCES : FAKE_INSTANCES)[region] || [];
    return {
      Reservations: list.length
        ? [{ Instances: list.map(i => ({ InstanceId: i.InstanceId, InstanceType: i.InstanceType, State: { Name: i.State }, Tags: i.Tags, PublicIpAddress: i.PublicIp, LaunchTime: new Date('2026-09-01T00:00:00Z') })) }]
        : []
    };
  });
  ec2.on(DescribeVolumesCommand).callsFake(async (_i: any, getClient: any) => {
    const region = await getClient().config.region();
    const creds = await getClient().config.credentials();
    return { Volumes: region === 'ap-south-1' && !creds.accessKeyId.startsWith('ASIALINKED') ? FAKE_VOLUMES : [] };
  });
  ec2.on(DescribeAddressesCommand).resolves({ Addresses: [] });
  rds.on(DescribeDBInstancesCommand).resolves({ DBInstances: [] });
  s3.on(ListBucketsCommand).callsFake(() => {
    if (s3Failing) {
      const e: any = new Error('slow');
      e.name = 'TimeoutError';
      throw e;
    }
    return { Buckets: FAKE_BUCKETS.map(Name => ({ Name, CreationDate: new Date('2026-01-01T00:00:00Z') })) };
  });
  ct.on(LookupEventsCommand).resolves({ Events: [] });
  inv.on(ListInvoiceSummariesCommand).callsFake(fakeInvoices);
}

export function uninstallFakeAws() {
  mocks.forEach(m => m.restore());
  delete process.env.AWS_ACCESS_KEY_ID;
  delete process.env.AWS_SECRET_ACCESS_KEY;
}
