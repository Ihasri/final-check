export function formatTimestamp(timestampSec: string | number | null | undefined): string {
  if (timestampSec === null || timestampSec === undefined || timestampSec === '') {
    return '-';
  }

  // mysql2 returns DECIMAL columns as strings such as "1.00".
  const totalSeconds = Number(timestampSec);
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return '-';
  }

  const wholeSeconds = Math.floor(totalSeconds);
  const minutes = Math.floor(wholeSeconds / 60);
  const seconds = wholeSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatDateTime(isoTimestamp: string): string {
  const parsedDate = new Date(isoTimestamp);
  if (Number.isNaN(parsedDate.getTime())) {
    return isoTimestamp;
  }
  return parsedDate.toLocaleString();
}

export function getStatusBadgeClass(status: string): string {
  const normalized = status.toLowerCase();
  if (normalized === 'pass' || normalized === 'passed') {
    return 'badge badge-pass';
  }
  if (normalized === 'partial') {
    return 'badge badge-partial';
  }
  if (normalized === 'issues_found') {
    return 'badge badge-issues';
  }
  return 'badge badge-neutral';
}

export function getStatusLabel(status: string): string {
  const normalized = status.toLowerCase();
  if (normalized === 'pass' || normalized === 'passed') {
    return 'pass';
  }
  if (normalized === 'issues_found') {
    return 'issues found';
  }
  return status.replace(/_/g, ' ');
}

export function getSeverityBadgeClass(severity: string): string {
  const normalized = severity.toLowerCase();
  if (normalized === 'error') {
    return 'badge badge-error';
  }
  if (normalized === 'warning') {
    return 'badge badge-warning';
  }
  return 'badge badge-neutral';
}
