import { formatDayTime } from '../../shared/format.ts';

/** "24 Nov 2026, 07:14", or a dash. */
export const formatDateTime = (iso: string | null) => formatDayTime(iso, '—');
