import { notFound } from 'next/navigation';
import { getLesson, getTopic } from '@/lib/queries';
import LessonContent from './LessonContent';

export const dynamic = 'force-dynamic';

/**
 * Chrome-less lesson body, hosted by the native LessonPage in a web view.
 *
 * Mermaid has no native macOS renderer, so the diagrams — which are the whole
 * point of a lesson — have to be drawn by a JS engine. Everything around this
 * (title bar, toolbar, navigation) is native SwiftUI; only the rendered
 * document lives here.
 */
export default async function EmbeddedLesson({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const topic = getTopic(id);
  if (!topic) notFound();

  const lesson = getLesson(id);
  if (!lesson || lesson.status !== 'done') {
    return (
      <div className="p-10 text-sm text-muted">
        No lesson has been generated for this topic yet.
      </div>
    );
  }

  return <LessonContent markdown={lesson.content_md} />;
}
