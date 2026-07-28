import './lesson.css';

/**
 * Root layout for content hosted inside the native app's web views.
 *
 * A separate root layout (via route groups) rather than a nested one, because a
 * nested layout would still inherit the site header and status bar — the app
 * supplies all of that natively, so the embed must render the document alone.
 */
export const metadata = { title: 'Roadmap Assistant lesson' };

export default function EmbedLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="embed-root">{children}</div>
      </body>
    </html>
  );
}
