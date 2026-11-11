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
});
