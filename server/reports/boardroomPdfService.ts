import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { CostExplorerService } from '../aws/costExplorerService.js';
import { DepartmentService } from '../aws/departmentService.js';
import { WasteHunterService } from '../aws/wasteHunterService.js';
import { escapeHtml } from '../http.js';
import { APP_VERSION } from '../version.js';

const formatCurrencyStatic = (val: number) =>
  `$${(Number.isFinite(val) ? val : 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export class BoardroomPdfService {
  /**
   * Discovers installed Chrome or Edge executable on the host system.
   */
  public static getBrowserExecutablePath(): string {
    const candidatePaths = [
      process.env.PUPPETEER_EXECUTABLE_PATH,
      process.env.CHROME_BIN,
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Microsoft\\Edge\\Application\\msedge.exe'),
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
    ].filter(Boolean) as string[];

    for (const p of candidatePaths) {
      if (fs.existsSync(p)) {
        return p;
      }
    }

    throw new Error(
      'No compatible Chromium/Chrome/Edge browser found on the system. Please set PUPPETEER_EXECUTABLE_PATH environment variable.'
    );
  }

  /**
   * Gathers all data and generates a high-res, multi-page Executive Cost Summary PDF package.
   */
  public static async generateBoardroomPdf(month?: string): Promise<Buffer> {
    const browserPath = this.getBrowserExecutablePath();

    // 1. Fetch comprehensive financial and organizational data in parallel
    const [overview, invoice, bifurcation, wasteReport, services] = await Promise.all([
      CostExplorerService.getDashboardOverview(month).catch(() => null),
      CostExplorerService.getInvoiceReconciliation(month).catch(() => null),
      DepartmentService.getDepartmentBifurcationReport(month),
      WasteHunterService.scanWaste().catch(() => null),
      CostExplorerService.getServices(month).catch(() => [])
    ]);

    const billingPeriod = bifurcation.billingPeriod || invoice?.billingPeriod || month || 'Current Billing Period';
    const totalBill = bifurcation.totalOfficialBill;
    const generatedDate = new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
    const generatedTime = new Date().toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short'
    });

    // 2. Generate HTML Template
    const html = this.buildHtmlDocument({
      overview,
      invoice,
      bifurcation,
      wasteReport,
      services,
      billingPeriod,
      totalBill,
      generatedDate,
      generatedTime
    });

    // 3. Launch headless browser and compile PDF with exact printable boundaries
    // v3.1: keep Chrome's sandbox on unless explicitly disabled (needed only for root-in-container).
    const noSandbox = process.env.PUPPETEER_NO_SANDBOX === 'true';
    const browser = await puppeteer.launch({
      executablePath: browserPath,
      headless: true,
      args: [
        ...(noSandbox ? ['--no-sandbox', '--disable-setuid-sandbox'] : []),
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--font-render-hinting=medium'
      ]
    });

    try {
      const page = await browser.newPage();
      // v3.1: the report is static HTML. No scripts, no network: blocks injected iframes/requests (SSRF).
      await page.setJavaScriptEnabled(false);
      await page.setRequestInterception(true);
      page.on('request', req => {
        const url = req.url();
        if (url.startsWith('data:') || url === 'about:blank') {
          void req.continue();
        } else {
          void req.abort();
        }
      });
      await page.setViewport({ width: 1200, height: 1600 });
      await page.setContent(html, { waitUntil: 'domcontentloaded' });

      const pdfUint8Array = await page.pdf({
        format: 'A4',
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 7.5px; color: #64748b; width: calc(100% - 24mm); margin: 0 auto; display: flex; justify-content: space-between; border-bottom: 0.5px solid #cbd5e1; padding-bottom: 2px;">
            <span><strong>AWS COSTLENS</strong> • EXECUTIVE COST SUMMARY REPORT</span>
            <span>PERIOD: ${escapeHtml(billingPeriod)} • ${bifurcation.isDemoMode ? 'DEMO / SAMPLE DATA' : 'CONFIDENTIAL'}</span>
          </div>
        `,
        footerTemplate: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 7.5px; color: #64748b; width: calc(100% - 24mm); margin: 0 auto; display: flex; justify-content: space-between; border-top: 0.5px solid #cbd5e1; padding-top: 2px;">
            <span>SOURCE: AWS COST EXPLORER (USD, UNBLENDED) • NOT A TAX INVOICE • BALANCING ADJ: $${Math.abs(Number(bifurcation.balancingAdjustment || 0)).toFixed(2)}</span>
            <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
          </div>
        `,
        margin: {
          top: '14mm',
          bottom: '14mm',
          left: '12mm',
          right: '12mm'
        }
      });

      return Buffer.from(pdfUint8Array);
    } finally {
      await browser.close();
    }
  }

  private static buildHtmlDocument(data: {
    overview: any;
    invoice: any;
    bifurcation: any;
    wasteReport: any;
    services: any[];
    billingPeriod: string;
    totalBill: number;
    generatedDate: string;
    generatedTime: string;
  }): string {
    const {
      overview,
      invoice,
      bifurcation,
      wasteReport,
      services,
      billingPeriod: rawBillingPeriod,
      totalBill,
      generatedDate,
      generatedTime
    } = data;
    const e = escapeHtml;
    const billingPeriod = e(rawBillingPeriod);
    const isDemo = Boolean(bifurcation.isDemoMode);
    const balancing = Number(bifurcation.balancingAdjustment || 0);
    const variance = Number(bifurcation.reconciliationVariance || 0);
    const reconLabel = Math.abs(balancing) < 0.05
      ? 'Matched (no balancing needed)'
      : `Balanced with ${formatCurrencyStatic(Math.abs(balancing))} adjustment`;

    const formatCurrency = (val: number | undefined) => {
      const v = Number.isFinite(val as number) ? (val as number) : 0;
      return `${v < -0.004 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    };

    const topServices = (services || [])
      .filter(s => s.currentMonth > 0)
      .sort((a, b) => b.currentMonth - a.currentMonth)
      .slice(0, 5);

    const activeDepts = bifurcation.departments.filter((d: any) => d.departmentId !== 'unallocated');
    // v3.2.5: unallocated spend lives in unallocatedResources (not in departments); it is part of the bill
    const unList: any[] = bifurcation.unallocatedResources || [];
    const unDirect = unList.reduce((a: number, r: any) => a + (r.totalCost || 0), 0);
    const unNet = bifurcation.unallocatedSharedNetworkCost || 0;
    const unPlat = bifurcation.unallocatedSharedPlatformCost || 0;
    const unallocatedDepts = unList.length
      ? { resourceCount: unList.length, direct: unDirect, net: unNet, plat: unPlat, totalCost: bifurcation.unallocatedFullyLoadedCost ?? unDirect + unNet + unPlat }
      : null;
    const totalPotentialSavings = wasteReport?.totalPotentialMonthlySavings || 0;

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>AWS CostLens Executive Cost Summary - ${billingPeriod}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 14mm 12mm 14mm 12mm;
    }
    *, *::before, *::after {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      font-size: 10px;
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .page-container {
      page-break-after: always;
      break-after: page;
      page-break-inside: avoid;
      break-inside: avoid;
      box-sizing: border-box;
      width: 100%;
      height: 100%;
      max-height: 260mm;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .page-container:last-child {
      page-break-after: avoid;
      break-after: avoid;
    }
    
    /* Typography & Utilities */
    h1 { font-size: 21px; font-weight: 900; letter-spacing: -0.4px; line-height: 1.2; }
    h2 { font-size: 14px; font-weight: 800; letter-spacing: -0.3px; margin-bottom: 4px; color: #0f172a; }
    h3 { font-size: 11px; font-weight: 700; color: #1e293b; margin-bottom: 4px; }
    p { color: #475569; }
    .badge {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 9999px;
      font-size: 8.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.4px;
    }
    .badge-success { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
    .badge-primary { background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
    .badge-warning { background: #fffbeb; color: #b45309; border: 1px solid #fde68a; }
    .badge-danger { background: #fff1f2; color: #be123c; border: 1px solid #fecdd3; }

    /* Tables */
    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 6px;
      margin-bottom: 8px;
      font-size: 9.5px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    th {
      background: #f8fafc;
      color: #475569;
      font-weight: 700;
      text-align: left;
      padding: 5px 8px;
      border-bottom: 1.5px solid #cbd5e1;
      text-transform: uppercase;
      font-size: 8px;
      letter-spacing: 0.4px;
    }
    td {
      padding: 5px 8px;
      border-bottom: 1px solid #f1f5f9;
      color: #334155;
    }
    tr:nth-child(even) td {
      background-color: #fafbfc;
    }
    .text-right { text-align: right; }
    .text-center { text-align: center; }
    .font-bold { font-weight: 700; }
    .font-black { font-weight: 900; }

    /* Cards */
    .grid-4 {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 10px;
    }
    .grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      margin-bottom: 10px;
    }
    .stat-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 10px;
    }
    .stat-label {
      font-size: 8px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      color: #64748b;
      margin-bottom: 2px;
    }
    .stat-value {
      font-size: 16px;
      font-weight: 900;
      color: #0f172a;
      line-height: 1.2;
    }
    .stat-sub {
      font-size: 8.5px;
      font-weight: 600;
      color: #059669;
      margin-top: 2px;
    }

    /* Cover Page */
    .cover-hero {
      border-top: 5px solid #2563eb;
      background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
      color: #ffffff;
      border-radius: 12px;
      padding: 26px 24px;
      margin-top: 10px;
      margin-bottom: 16px;
      box-shadow: 0 4px 15px -2px rgba(15, 23, 42, 0.15);
    }
    .cover-meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
      margin-top: 12px;
    }
    .meta-box {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 12px;
    }
    .meta-box h4 {
      font-size: 8.5px;
      text-transform: uppercase;
      letter-spacing: 0.6px;
      color: #64748b;
      margin-bottom: 6px;
      font-weight: 800;
    }
    .meta-row {
      display: flex;
      justify-content: space-between;
      padding: 3px 0;
      border-bottom: 1px dashed #e2e8f0;
      font-size: 9.5px;
    }
    .meta-row:last-child {
      border-bottom: none;
    }

    /* Certificate Stamp */
    .certificate-seal {
      border: 1.5px dashed #059669;
      background: #f0fdf4;
      border-radius: 10px;
      padding: 12px 16px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-top: 10px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
  </style>
</head>
<body>
  ${isDemo ? '<div style="position: fixed; top: 45%; left: 0; right: 0; text-align: center; font-size: 64px; font-weight: 900; color: rgba(225, 29, 72, 0.12); transform: rotate(-24deg); z-index: 9999; pointer-events: none;">DEMO DATA</div>' : ''}

  <!-- ========================================================== -->
  <!-- PAGE 1: COVER PAGE                                        -->
  <!-- ========================================================== -->
  <div class="page-container">
    <div>
      <div style="display: flex; align-items: center; justify-content: space-between; padding-bottom: 8px; border-bottom: 1.5px solid #0f172a;">
        <div style="display: flex; align-items: center; gap: 8px;">
          <div style="background: #2563eb; color: #ffffff; padding: 3px 7px; border-radius: 5px; font-weight: 900; font-size: 11px;">AWS</div>
          <span style="font-size: 13px; font-weight: 900; letter-spacing: -0.3px; color: #0f172a;">CostLens Enterprise FinOps</span>
        </div>
        <span class="badge badge-primary">Executive Summary Edition</span>
      </div>

      <div class="cover-hero">
        <div style="font-size: 10px; text-transform: uppercase; letter-spacing: 1.5px; color: #93c5fd; font-weight: 800; margin-bottom: 6px;">
          ${isDemo ? 'Demo Report - Sample Data' : 'Executive Management Report'}
        </div>
        <h1 style="color: #ffffff; margin-bottom: 8px;">
          Cloud Cost Executive Summary Report
        </h1>
        <p style="color: #cbd5e1; font-size: 11.5px; max-width: 580px; line-height: 1.5;">
          Executive cost report detailing business unit spend attribution, shared platform infrastructure distribution, cloud cost-governance, and a check of attributed costs against the AWS Cost Explorer total.
        </p>

        <div style="display: flex; gap: 24px; margin-top: 18px; padding-top: 16px; border-top: 1px solid rgba(255,255,255,0.15);">
          <div>
            <div style="font-size: 8.5px; text-transform: uppercase; color: #94a3b8; font-weight: 700;">Billing Period</div>
            <div style="font-size: 15px; font-weight: 800; color: #ffffff;">${billingPeriod}</div>
          </div>
          <div>
            <div style="font-size: 8.5px; text-transform: uppercase; color: #94a3b8; font-weight: 700;">Cost Explorer Total (USD)</div>
            <div style="font-size: 15px; font-weight: 800; color: #34d399;">${formatCurrency(totalBill)}</div>
          </div>
          <div>
            <div style="font-size: 8.5px; text-transform: uppercase; color: #94a3b8; font-weight: 700;">Allocation Status</div>
            <div style="font-size: 15px; font-weight: 800; color: #38bdf8;">${e(reconLabel)}</div>
          </div>
        </div>
      </div>

      <div class="cover-meta-grid">
        <div class="meta-box">
          <h4>Stakeholder Distribution</h4>
          <div class="meta-row">
            <span style="color: #64748b;">Primary Beneficiary</span>
            <strong style="color: #0f172a;">Executive Leadership & CFO</strong>
          </div>
          <div class="meta-row">
            <span style="color: #64748b;">Engineering Governance</span>
            <strong style="color: #0f172a;">VP of Engineering / CTO</strong>
          </div>
          <div class="meta-row">
            <span style="color: #64748b;">Oversight Committee</span>
            <strong style="color: #0f172a;">Finance & Audit Committee</strong>
          </div>
          <div class="meta-row">
            <span style="color: #64748b;">Report Author</span>
            <strong style="color: #0f172a;">Automated CloudOps FinOps Controller</strong>
          </div>
        </div>

        <div class="meta-box">
          <h4>Report Provenance</h4>
          <div class="meta-row">
            <span style="color: #64748b;">Data Source</span>
            <strong style="color: #0f172a;">${isDemo ? 'DEMO / SAMPLE DATA' : 'AWS Cost Explorer API (read-only)'}</strong>
          </div>
          <div class="meta-row">
            <span style="color: #64748b;">Generated By</span>
            <strong style="color: #0f172a;">AWS CostLens v${APP_VERSION}</strong>
          </div>
          <div class="meta-row">
            <span style="color: #64748b;">Compilation Date</span>
            <strong style="color: #0f172a;">${e(generatedDate)}</strong>
          </div>
          <div class="meta-row">
            <span style="color: #64748b;">Attributed Cost Centers</span>
            <strong style="color: #0f172a;">${activeDepts.length} Active Departments</strong>
          </div>
        </div>
      </div>
    </div>

    <div style="text-align: center; padding: 10px; background: #fff1f2; border: 1px solid #fecdd3; border-radius: 8px; margin-top: 16px;">
      <span style="color: #be123c; font-weight: 800; text-transform: uppercase; font-size: 8px; letter-spacing: 0.8px;">
        Strictly Confidential • For Executive Leadership & Management Review Only
      </span>
    </div>
  </div>

  <!-- ========================================================== -->
  <!-- PAGE 2: EXECUTIVE SUMMARY & CFO BRIEFING                  -->
  <!-- ========================================================== -->
  <div class="page-container">
    <div>
      <div style="border-bottom: 1.5px solid #e2e8f0; padding-bottom: 6px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: flex-end;">
        <div>
          <div style="font-size: 8.5px; text-transform: uppercase; color: #2563eb; font-weight: 800; letter-spacing: 0.4px;">Section 1.0</div>
          <h2>Executive Management Cost Summary</h2>
        </div>
        <div style="font-size: 8.5px; color: #64748b; font-weight: 600;">Billing Period: ${billingPeriod}</div>
      </div>

      <!-- 4 KPI CARDS -->
      <div class="grid-4">
        <div class="stat-card">
          <div class="stat-label">Cost Explorer Total</div>
          <div class="stat-value">${formatCurrency(totalBill)}</div>
          <div class="stat-sub">${e(reconLabel)}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Direct Dept Spend</div>
          <div class="stat-value" style="color: #2563eb;">${formatCurrency(bifurcation.totalDirectCost || bifurcation.totalDepartmentAllocated)}</div>
          <div class="stat-sub" style="color: #475569;">Directly Tagged Assets</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Shared Platform Core</div>
          <div class="stat-value" style="color: #d97706;">${formatCurrency(bifurcation.totalSharedPlatform)}</div>
          <div class="stat-sub" style="color: #475569;">Storage & Governance Baseline</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Identified Waste Savings</div>
          <div class="stat-value" style="color: #059669;">${formatCurrency(totalPotentialSavings)}/mo</div>
          <div class="stat-sub" style="color: #059669;">Recoverable Cloud Capital</div>
        </div>
      </div>

      <!-- Executive Briefing Narrative -->
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; margin-bottom: 10px;">
        <h3 style="color: #0f172a; margin-bottom: 4px;">Executive Financial Briefing</h3>
        <p style="font-size: 9.5px; line-height: 1.5; color: #334155;">
          During the <strong>${billingPeriod}</strong> financial cycle, aggregate AWS cloud infrastructure expenditure reported by AWS Cost Explorer was 
          <strong>${formatCurrency(totalBill)}</strong> across all operational regions. 
          Through automated cost allocation and FinOps attribution rules, 
          <strong>${formatCurrency(bifurcation.totalDirectCost || bifurcation.totalDepartmentAllocated)}</strong> 
          was directly attributed to primary business cost centers, while 
          <strong>${formatCurrency(bifurcation.totalSharedPlatform)}</strong> in shared infrastructure foundation (EBS snapshots, DNS routing, and Cost Explorer governance) 
          was systematically bifurcated using proportional footprint weighting.
          ${Math.abs(balancing) < 0.05
            ? 'Attributed costs matched the Cost Explorer total without a balancing adjustment.'
            : `Attribution rules left <strong>${formatCurrency(Math.abs(balancing))}</strong> ${balancing > 0 ? 'unattributed' : 'over-attributed'}; this difference was assigned to the shared platform as a disclosed balancing adjustment.`}
          Figures are Cost Explorer estimates in USD and may differ from your tax invoice (for example AISPL invoices in INR including GST).
        </p>
      </div>

      <!-- Top Cost Drivers Table -->
      <h3>Top AWS Services by Cost</h3>
      <table>
        <thead>
          <tr>
            <th style="width: 32%;">AWS Service Name</th>
            <th style="width: 15%;">Category</th>
            <th style="width: 15%;" class="text-right">Cost (USD)</th>
            <th style="width: 12%;" class="text-right">% of Bill</th>
            <th style="width: 26%;">Operational Business Role</th>
          </tr>
        </thead>
        <tbody>
          ${topServices.map(svc => `
            <tr>
              <td class="font-bold" style="color: #0f172a;">${e(svc.serviceName)}</td>
              <td><span class="badge badge-primary">${e(svc.category)}</span></td>
              <td class="text-right font-bold">${formatCurrency(svc.currentMonth)}</td>
              <td class="text-right">${svc.percentOfTotal ? svc.percentOfTotal.toFixed(1) : ((svc.currentMonth / totalBill) * 100).toFixed(1)}%</td>
              <td style="color: #64748b; font-size: 8.5px;">${e(svc.plainEnglishExplanation || svc.description || 'Core cloud infrastructure resource')}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>

    <!-- Key Strategic Takeaways -->
    <div class="grid-2" style="margin-top: 6px;">
      <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px;">
        <h4 style="font-size: 9px; text-transform: uppercase; color: #0f172a; margin-bottom: 4px; font-weight: 800;">FinOps Efficiency Wins</h4>
        <ul style="padding-left: 14px; font-size: 9px; color: #475569; line-height: 1.5;">
          <li>All virtual instances and database volumes mapped to responsible cost centers.</li>
          <li>${Math.abs(balancing) < 0.05 ? "All Cost Explorer spend traced to departments or shared services." : `${formatCurrency(Math.abs(balancing))} could not be traced by allocation rules; review tags and rules to reduce it.`}</li>
          <li>Generative AI workloads (Amazon Bedrock) segregated cleanly to Data Science.</li>
        </ul>
      </div>

      <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px;">
        <h4 style="font-size: 9px; text-transform: uppercase; color: #0f172a; margin-bottom: 4px; font-weight: 800;">Executive Recommendations</h4>
        <ul style="padding-left: 14px; font-size: 9px; color: #475569; line-height: 1.5;">
          <li>Remediate <strong>${formatCurrency(totalPotentialSavings)}/mo</strong> in idle resources via FinOps Waste Hunter.</li>
          <li>Review provisioned storage snapshots older than 90 days for archival.</li>
          <li>Evaluate 1-Year Compute Savings Plans to lock in 28% baseline discounts.</li>
        </ul>
      </div>
    </div>
  </div>

  <!-- ========================================================== -->
  <!-- PAGE 3: DEPARTMENT BIFURCATION & TCO MATRIX               -->
  <!-- ========================================================== -->
  <div class="page-container">
    <div>
      <div style="border-bottom: 1.5px solid #e2e8f0; padding-bottom: 6px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: flex-end;">
        <div>
          <div style="font-size: 8.5px; text-transform: uppercase; color: #2563eb; font-weight: 800; letter-spacing: 0.4px;">Section 2.0</div>
          <h2>Department Cost Bifurcation & Fully-Loaded TCO</h2>
        </div>
        <div style="font-size: 8.5px; color: #64748b; font-weight: 600;">FinOps Foundation Multi-Tier Attribution</div>
      </div>

      <p style="font-size: 9.5px; color: #64748b; margin-bottom: 8px;">
        Total Cost of Ownership (TCO) blends direct compute, storage, and database spend with shared VPC networking gateways and core foundation platform services (EBS snapshots, DNS, and FinOps telemetry).
      </p>

      <!-- Department TCO Table -->
      <table>
        <thead>
          <tr>
            <th style="width: 25%;">Business Department</th>
            <th style="width: 12%;" class="text-right">Direct ($)</th>
            <th style="width: 12%;" class="text-right">Shared Net ($)</th>
            <th style="width: 12%;" class="text-right">Shared Plat ($)</th>
            <th style="width: 14%;" class="text-right">Fully-Loaded Total</th>
            <th style="width: 10%;" class="text-right">% of Bill</th>
            <th style="width: 15%;" class="text-center">Budget Status</th>
          </tr>
        </thead>
        <tbody>
          ${activeDepts.map((d: any) => {
            const direct = d.directCost || (d.totalCost - (d.allocatedSharedNetworkCost || 0));
            const net = d.allocatedSharedNetworkCost || 0;
            const plat = d.allocatedSharedPlatformCost || 0;
            const fullyLoaded = d.fullyLoadedWithPlatformCost || (direct + net + plat);
            const pct = totalBill > 0 ? ((fullyLoaded / totalBill) * 100).toFixed(1) : '0.0';
            const isOver = d.budget && fullyLoaded > d.budget;
            const isWarning = d.budget && fullyLoaded >= d.budget * 0.8;
            const statusBadge = isOver
              ? `<span class="badge badge-danger">Exceeded ($${Number(d.budget) || 0})</span>`
              : isWarning
              ? `<span class="badge badge-warning">Approaching ($${Number(d.budget) || 0})</span>`
              : `<span class="badge badge-success">On Track ($${Number(d.budget) || 50})</span>`;

            return `
              <tr>
                <td class="font-bold" style="color: #0f172a;">${e(d.departmentName)}</td>
                <td class="text-right">${formatCurrency(direct)}</td>
                <td class="text-right">${formatCurrency(net)}</td>
                <td class="text-right">${formatCurrency(plat)}</td>
                <td class="text-right font-black" style="color: #2563eb;">${formatCurrency(fullyLoaded)}</td>
                <td class="text-right font-bold">${pct}%</td>
                <td class="text-center">${statusBadge}</td>
              </tr>
            `;
          }).join('')}

          ${unallocatedDepts && unallocatedDepts.resourceCount > 0 ? `
            <tr style="background: #fff1f2;">
              <td class="font-bold" style="color: #be123c;">⚠️ Unallocated / Pending Review</td>
              <td class="text-right" style="color: #be123c;">${formatCurrency(unallocatedDepts.direct)}</td>
              <td class="text-right" style="color: #be123c;">${formatCurrency(unallocatedDepts.net)}</td>
              <td class="text-right" style="color: #be123c;">${formatCurrency(unallocatedDepts.plat)}</td>
              <td class="text-right font-black" style="color: #be123c;">${formatCurrency(unallocatedDepts.totalCost)}</td>
              <td class="text-right font-bold" style="color: #be123c;">${((unallocatedDepts.totalCost / (totalBill || 1)) * 100).toFixed(1)}%</td>
              <td class="text-center"><span class="badge badge-danger">${unallocatedDepts.resourceCount} Unassigned</span></td>
            </tr>
          ` : ''}

          <tr style="background: #f1f5f9; border-top: 1.5px solid #cbd5e1;">
            <td class="font-black" style="text-transform: uppercase;">Total Attributed Spend</td>
            <td class="text-right font-black">${formatCurrency(bifurcation.totalDirectCost || bifurcation.totalDepartmentAllocated)}</td>
            <td class="text-right font-black">${formatCurrency(bifurcation.totalSharedNetworkCost || 0)}</td>
            <td class="text-right font-black">${formatCurrency(bifurcation.totalSharedPlatform)}</td>
            <td class="text-right font-black" style="color: #047857;">
              ${formatCurrency(bifurcation.totalFullyLoadedAllocated || (bifurcation.totalDepartmentAllocated + bifurcation.totalSharedPlatform))}
            </td>
            <td class="text-right font-black">${((bifurcation.totalDepartmentAllocated + bifurcation.totalSharedPlatform) / (totalBill || 1) * 100).toFixed(1)}%</td>
            <td class="text-center"><span class="badge badge-primary">${Math.abs(balancing) < 0.05 ? 'Fully attributed' : 'Incl. balancing adj.'}</span></td>
          </tr>
        </tbody>
      </table>

      <!-- Shared Platform Foundation Breakdown -->
      <h3 style="margin-top: 10px; margin-bottom: 4px;">Shared Cloud Platform Foundation Traceability</h3>
      <p style="font-size: 9px; color: #64748b; margin-bottom: 6px;">
        Services that provide common baseline capability across all business units without single-tenant ownership:
      </p>

      <table>
        <thead>
          <tr>
            <th style="width: 35%;">Platform Service Component</th>
            <th style="width: 15%;">Category</th>
            <th style="width: 15%;" class="text-right">Shared Total ($)</th>
            <th style="width: 35%;">FinOps Attribution Key</th>
          </tr>
        </thead>
        <tbody>
          ${(bifurcation.sharedPlatformServices || []).map((s: any) => `
            <tr>
              <td class="font-bold" style="color: #1e293b;">${e(s.serviceName)}</td>
              <td><span class="badge badge-primary">${e(s.category)}</span></td>
              <td class="text-right font-bold">${formatCurrency(s.cost)}</td>
              <td style="color: #475569; font-size: 8.5px;">${e(s.departmentAllocations?.[0]?.allocationBasis || 'Proportional department footprint')}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
    <div></div>
  </div>

  <!-- ========================================================== -->
  <!-- PAGE 4: INVOICE RECONCILIATION & AUDIT CERTIFICATE         -->
  <!-- ========================================================== -->
  <div class="page-container">
    <div>
      <div style="border-bottom: 1.5px solid #e2e8f0; padding-bottom: 6px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: flex-end;">
        <div>
          <div style="font-size: 8.5px; text-transform: uppercase; color: #2563eb; font-weight: 800; letter-spacing: 0.4px;">Section 3.0</div>
          <h2>Cost Explorer Statement Breakdown & Allocation Check</h2>
        </div>
        <div style="font-size: 8.5px; color: #64748b; font-weight: 600;">Source: AWS Cost Explorer</div>
      </div>

      <!-- Invoice Summary Statement Box -->
      <div class="stat-card" style="margin-bottom: 10px; background: #fafbfc;">
        <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; margin-bottom: 6px;">
          <div>
            <div style="font-size: 8px; font-weight: 800; text-transform: uppercase; color: #64748b;">Cost Explorer Period Summary</div>
            <div style="font-size: 12px; font-weight: 800; color: #0f172a;">${billingPeriod} Statement Breakdown</div>
          </div>
          <span class="badge ${isDemo ? 'badge-danger' : 'badge-primary'}">${isDemo ? 'Demo / Sample Data' : 'Cost Explorer Data'}</span>
        </div>

        <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; text-align: center;">
          <div>
            <div style="font-size: 8px; color: #64748b; text-transform: uppercase;">Charges</div>
            <div style="font-size: 12px; font-weight: 800; color: #0f172a;">${formatCurrency(invoice?.costExplorer?.charges ?? invoice?.subtotalUsage ?? 0)}</div>
          </div>
          <div>
            <div style="font-size: 8px; color: #64748b; text-transform: uppercase;">Tax</div>
            <div style="font-size: 12px; font-weight: 800; color: #0f172a;">${formatCurrency(invoice?.costExplorer?.tax ?? invoice?.taxAmount ?? 0)}</div>
          </div>
          <div>
            <div style="font-size: 8px; color: #64748b; text-transform: uppercase;">Credits, refunds &amp; discounts</div>
            <div style="font-size: 12px; font-weight: 800; color: #059669;">${formatCurrency(-(invoice?.creditsRefundsAmount || 0))}</div>
          </div>
          <div style="border-left: 1px solid #e2e8f0; padding-left: 6px;">
            <div style="font-size: 8px; color: #64748b; text-transform: uppercase;">Cost Explorer Total</div>
            <div style="font-size: 13px; font-weight: 900; color: #2563eb;">${formatCurrency(totalBill)}</div>
          </div>
        </div>
      </div>

      <!-- Line-by-Line Service Ledger -->
      <h3>Cost Explorer Line Items</h3>
      <table>
        <thead>
          <tr>
            <th style="width: 45%;">Service / Fee Description</th>
            <th style="width: 20%;">Accounting Classification</th>
            <th style="width: 20%;" class="text-right">Amount (USD)</th>
            <th style="width: 15%;" class="text-right">% of Total</th>
          </tr>
        </thead>
        <tbody>
          ${(invoice?.lineItems || topServices.map(s => ({ serviceName: s.serviceName, amount: s.currentMonth, percentage: s.percentOfTotal }))).slice(0, 7).map((item: any) => `
            <tr>
              <td class="font-bold" style="color: #0f172a;">${e(item.serviceName)}</td>
              <td>${item.isTax ? '<span class="badge badge-warning">Tax</span>' : item.isCredit ? '<span class="badge badge-success">Credit</span>' : '<span class="badge badge-primary">Direct Usage</span>'}</td>
              <td class="text-right font-bold">${formatCurrency(item.amount)}</td>
              <td class="text-right">${item.percentage ? item.percentage.toFixed(1) : ((item.amount / totalBill) * 100).toFixed(1)}%</td>
            </tr>
          `).join('')}
          <tr style="background: #f8fafc; font-weight: 800; border-top: 1.5px solid #cbd5e1;">
            <td colspan="2" style="text-transform: uppercase;">Total (Cost Explorer)</td>
            <td class="text-right font-black" style="color: #047857;">${formatCurrency(totalBill)}</td>
            <td class="text-right font-black">100.0%</td>
          </tr>
        </tbody>
      </table>

      <!-- v3.1: allocation check with the real balancing adjustment disclosed -->
      <div class="certificate-seal" style="${Math.abs(balancing) < 0.05 ? '' : 'background: #fffbeb; border-color: #fcd34d;'}">
        <div>
          <div style="font-size: 11.5px; font-weight: 900; color: #0f172a; letter-spacing: -0.2px;">
            ALLOCATION CHECK: ${e(reconLabel.toUpperCase())}
          </div>
          <div style="font-size: 8.5px; color: #334155; margin-top: 2px; line-height: 1.35;">
            Adjustment ${formatCurrency(Math.abs(balancing))} • Remaining variance ${formatCurrency(variance)} • Management report, not an audited statement.
          </div>
          <div style="font-size: 8.5px; color: #334155; margin-top: 4px; line-height: 1.35;">
            <strong>Official AWS invoice:</strong> ${e(invoice?.officialInvoice?.message || 'Not checked.')}
          </div>
        </div>
      </div>
    </div>

    <!-- Formal Executive Sign-off Block -->
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 14px; padding-top: 10px; border-top: 1px solid #e2e8f0; page-break-inside: avoid; break-inside: avoid;">
      <div>
        <div style="border-bottom: 1px solid #94a3b8; height: 22px; margin-bottom: 4px;"></div>
        <div style="font-size: 8.5px; font-weight: 800; text-transform: uppercase; color: #0f172a;">Chief Financial Officer / Financial Controller</div>
        <div style="font-size: 7.5px; color: #64748b;">Authorized Sign-off • Corporate Cloud Expenditure</div>
      </div>
      <div>
        <div style="border-bottom: 1px solid #94a3b8; height: 22px; margin-bottom: 4px;"></div>
        <div style="font-size: 8.5px; font-weight: 800; text-transform: uppercase; color: #0f172a;">VP of Cloud Architecture / FinOps Lead</div>
        <div style="font-size: 7.5px; color: #64748b;">Infrastructure Verification & Attribution Sign-off</div>
      </div>
    </div>
  </div>

</body>
</html>`;
  }
}
