import { describe, it, expect } from 'vitest';
import { BoardroomPdfService } from '../server/reports/boardroomPdfService.js';

describe('Boardroom PDF Export Engine (Server-Side Chromium)', () => {
  it('discovers a valid local browser executable on the system', () => {
    const browserPath = BoardroomPdfService.getBrowserExecutablePath();
    expect(browserPath).toBeDefined();
    expect(typeof browserPath).toBe('string');
    expect(browserPath.length).toBeGreaterThan(0);
  });

  it('generates a branded multi-page Executive Summary PDF buffer with exactly 4 pages (v3.1 honest wording)', async () => {
    const pdfBuffer = await BoardroomPdfService.generateBoardroomPdf('2026-11');
    expect(pdfBuffer).toBeDefined();
    expect(pdfBuffer.length).toBeGreaterThan(5000);

    // Check PDF magic bytes (%PDF)
    const header = pdfBuffer.subarray(0, 5).toString('ascii');
    expect(header).toContain('%PDF');

    // Check page count from PDF structure
    const pdfText = pdfBuffer.toString('latin1');
    const pageMatches = pdfText.match(/\/Type\s*\/Page\b/g);
    const countMatch = pdfText.match(/\/Count\s+(\d+)/);
    const pageCount = pageMatches ? pageMatches.length : (countMatch ? parseInt(countMatch[1], 10) : 0);

    console.log(`Generated PDF byte size: ${pdfBuffer.length}, Page count: ${pageCount}`);
    expect(pageCount).toBe(4);
  }, 30000);

  it('shows unallocated spend as its own row (part of the bill until assigned)', async () => {
    const { DepartmentService } = await import('../server/aws/departmentService.js');
    const rep: any = await DepartmentService.getDepartmentBifurcationReport('2026-11');
    rep.unallocatedResources = [{ totalCost: 100, computeCost: 100, storageCost: 0 }, { totalCost: 20.5, computeCost: 0, storageCost: 20.5 }];
    rep.unallocatedSharedNetworkCost = 3;
    rep.unallocatedSharedPlatformCost = 4;
    rep.unallocatedFullyLoadedCost = 127.5;
    const html: string = (BoardroomPdfService as any).buildHtmlDocument({
      billingPeriod: 'November 2026', overview: { currentMonthSpend: rep.totalOfficialBill, previousMonthSpend: 0, spendChangePercent: 0, projectedMonthEnd: 0, topService: { name: 'x', amount: 0, percentage: 0 }, topRegion: { name: 'x', amount: 0, percentage: 0 } },
      services: [], invoice: { totalInvoiceAmount: rep.totalOfficialBill, taxAmount: 0 }, bifurcation: rep, wasteReport: null
    });
    expect(html).toMatch(/Unallocated \/ Pending Review/);
    expect(html).toMatch(/\$127\.50/);
    expect(html).toMatch(/2 Unassigned/);
  });
});
