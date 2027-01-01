// Allowed downloadable material types + naming helpers (pure, testable).
export const ALLOWED_RESOURCE_EXTENSIONS = ['pdf', 'xlsx', 'xls', 'csv', 'docx', 'pptx', 'zip'] as const;
export const MAX_RESOURCE_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_THUMBNAIL_BYTES = 3 * 1024 * 1024; // 3 MB

export const RESOURCE_ACCEPT_ATTR =
  '.pdf,.xlsx,.xls,.csv,.docx,.pptx,.zip,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/zip';

/** Lowercase extension without the dot, or '' when there is none. */
export function getFileExtension(fileName: string): string {
  if (typeof fileName !== 'string') return '';
  const base = fileName.split(/[\\/]/).pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

export function isAllowedResourceFile(fileName: string, sizeBytes: number): boolean {
  const ext = getFileExtension(fileName);
  if (!(ALLOWED_RESOURCE_EXTENSIONS as readonly string[]).includes(ext)) return false;
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_RESOURCE_BYTES) return false;
  return true;
}

/** Make a filename safe for use inside a storage object path. */
export function sanitizeFileName(fileName: string, maxLength = 120): string {
  const base = (fileName || '').split(/[\\/]/).pop() || 'file';
  const cleaned = base
    .normalize('NFKD')
    .replace(/[^\w.\- ]+/g, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+/, '')
    .slice(-maxLength);
  return cleaned || 'file';
}

export function humanFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
