import { after } from 'next/server';
import { loadDashboard } from '@/src/dashboard/load';
import { processLabels } from '@/src/labels/process';
import { json } from '@/src/platform/http';
import { findVisitor } from '@/src/platform/session';

export const maxDuration = 60;

export async function GET(request: Request) {
  const range = new URL(request.url).searchParams.get('range');
  after(() => processLabels(5)); // Opening the dashboard also catches up on labels that are due.
  return json(
    await loadDashboard(range === 'today' || range === 'all' ? range : 'week', await findVisitor(request)),
  );
}
