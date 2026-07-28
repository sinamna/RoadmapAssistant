import type { Metadata } from 'next';
import { countDue, dueCountsByRoadmap, listFocusPlanSummaries, listRoadmaps } from '@/lib/queries';
import Sidebar from '@/components/Sidebar';
import StatusBar from '@/components/StatusBar';
import '../globals.css';

export const metadata: Metadata = {
  title: 'Roadmap Assistant',
  description: 'Personal learning roadmaps with spaced repetition',
};

export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const roadmaps = listRoadmaps();
  const due = dueCountsByRoadmap();
  const focus = listFocusPlanSummaries();

  const sidebarRoadmaps = roadmaps.map((r) => ({
    id: r.id,
    title: r.title,
    done: r.done_count,
    total: r.topic_count,
    due: due[r.id] ?? 0,
  }));
  const sidebarFocus = focus.map((f) => ({
    id: f.id,
    name: f.name,
    roadmaps: f.roadmaps.map((x) => x.title),
    active: f.active,
  }));

  return (
    <html lang="en">
      <body className="min-h-screen">
        <div className="flex h-screen overflow-hidden">
          <Sidebar roadmaps={sidebarRoadmaps} focus={sidebarFocus} totalDue={countDue()} />
          <div className="flex flex-1 flex-col overflow-hidden">
            <StatusBar />
            <main className="flex-1 overflow-y-auto px-6 py-8">{children}</main>
          </div>
        </div>
      </body>
    </html>
  );
}
