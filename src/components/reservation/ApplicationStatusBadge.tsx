import type { ApplicationStatus } from '@/lib/reservation/application';

const STYLES: Record<ApplicationStatus, { label: string; className: string }> = {
  Pending: { label: 'Under review', className: 'bg-warn-soft text-warn' },
  Approved: { label: 'Approved, pay the deposit', className: 'bg-ok-soft text-ok' },
  Rejected: { label: 'Not approved', className: 'bg-bad-soft text-bad' },
  Paid: { label: 'Deposit paid', className: 'bg-strong text-white' },
  Expired: { label: 'Expired', className: 'bg-page text-ink' },
};

export function ApplicationStatusBadge({ status }: { status: ApplicationStatus }) {
  const { label, className } = STYLES[status];
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${className}`}>{label}</span>;
}
