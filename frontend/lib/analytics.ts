import type { ActivityPoint, RecoveryPoint, StatusPoint } from '../components/charts';
import type { HistoryRow } from './types';

function localDayKey(date: Date): string {
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function activitySeries(history: HistoryRow[], days = 7): ActivityPoint[] {
  const points: ActivityPoint[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - offset);
    const key = localDayKey(date);
    const runs = history.filter((row) => localDayKey(new Date(row.created_at)) === key);
    points.push({
      day: new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(date),
      questions: runs.length,
      validated: runs.filter((row) => row.validated).length,
    });
  }
  return points;
}

export function statusDistribution(history: HistoryRow[]): StatusPoint[] {
  const counts = new Map<string, number>();
  history.forEach((row) => counts.set(row.status, (counts.get(row.status) ?? 0) + 1));
  return Array.from(counts, ([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count);
}

export function recoverySeries(history: HistoryRow[], limit = 10): RecoveryPoint[] {
  return history
    .slice(0, limit)
    .slice()
    .reverse()
    .map((row, index) => ({ run: `#${index + 1}`, attempts: row.recovery_attempts }));
}
