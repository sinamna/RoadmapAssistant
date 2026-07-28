import { notFound } from 'next/navigation';
import { getQA } from '@/lib/queries';
import LessonContent from '../../lesson/[id]/LessonContent';

export const dynamic = 'force-dynamic';

/** A single answered question, rendered with the lesson's markdown+mermaid pipeline. */
export default async function EmbeddedAnswer({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const qa = getQA(id);
  if (!qa) notFound();
  if (qa.status !== 'done') {
    return <div className="p-6 text-sm text-muted">Still thinking…</div>;
  }
  return <LessonContent markdown={qa.answer} />;
}
