import type { Metadata } from 'next';
import { DashboardView } from '@/components/dashboard/dashboard';
export const metadata: Metadata = { title: 'Dashboard, Alumnx Assistant' };
export const dynamic = 'force-dynamic';
export default function Page() {
  return <DashboardView />;
}
