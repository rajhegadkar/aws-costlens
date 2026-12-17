/**
 * v3.2.6: saves a Blob as a file and releases the temporary object URL afterwards
 * (some exports never released it).
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** File-name safe text (no path separators or characters Windows rejects). */
export function safeFileName(text: string): string {
  return String(text || 'report').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120);
}
