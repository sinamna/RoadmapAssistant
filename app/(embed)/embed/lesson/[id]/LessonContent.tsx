'use client';

import { useEffect, useId, useState } from 'react';
import ReactMarkdown from 'react-markdown';

/**
 * Renders lesson markdown, turning ```mermaid fences into real diagrams.
 *
 * Each diagram owns its own rendering rather than a parent effect scraping the
 * tree for `pre.mermaid` — that scraping approach silently rendered nothing,
 * because the query ran against markup react-markdown had not nested the way it
 * expected. Per-block components cannot get out of step with the markup.
 */
export default function LessonContent({ markdown }: { markdown: string }) {
  return (
    <div className="lesson ready">
      <ReactMarkdown
        components={{
          // react-markdown wraps fenced blocks in <pre><code>; intercept at
          // `pre` so a diagram replaces the whole block instead of nesting
          // inside a <pre> that styles it as code.
          pre({ children }) {
            const child = Array.isArray(children) ? children[0] : children;
            const props = (child as { props?: { className?: string; children?: unknown } })?.props;
            const cls = props?.className ?? '';
            if (props && /language-mermaid/.test(cls)) {
              return <Mermaid chart={String(props.children).replace(/\n$/, '')} />;
            }
            if (props && /language-check/.test(cls)) {
              return <CheckBlock body={String(props.children).replace(/\n$/, '')} />;
            }
            return <pre>{children}</pre>;
          },
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}

/** A "predict then reveal" active-recall prompt: question shown, answer hidden
 *  until the reader chooses to reveal it. Parses "Q: …" / "A: …". */
function CheckBlock({ body }: { body: string }) {
  const [revealed, setRevealed] = useState(false);
  const lines = body.split('\n');
  let question = '';
  const answerLines: string[] = [];
  let inAnswer = false;
  for (const line of lines) {
    const t = line.trim();
    if (!inAnswer && /^q:/i.test(t)) question = t.replace(/^q:/i, '').trim();
    else if (/^a:/i.test(t)) { inAnswer = true; answerLines.push(t.replace(/^a:/i, '').trim()); }
    else if (inAnswer) answerLines.push(line);
    else if (!question && t) question = t;
  }
  const answer = answerLines.join('\n').trim();

  return (
    <div className="my-4 rounded-lg border border-purple-500/30 bg-purple-500/[0.07] p-4 not-prose">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-purple-300">Check yourself</div>
      <p className="mt-1 font-medium">{question}</p>
      {revealed ? (
        <div className="mt-3 border-t border-purple-500/20 pt-3 text-sm text-muted">
          <ReactMarkdown>{answer}</ReactMarkdown>
        </div>
      ) : (
        <button
          onClick={() => setRevealed(true)}
          className="mt-3 rounded-full bg-purple-500/15 px-3 py-1 text-xs font-medium text-purple-200 hover:bg-purple-500/25"
        >
          👁 Predict, then reveal
        </button>
      )}
    </div>
  );
}

/** One Mermaid diagram, rendered client-side into inline SVG. */
function Mermaid({ chart }: { chart: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const reactId = useId();

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        mermaid.initialize({
          startOnLoad: false,
          theme: 'dark',
          securityLevel: 'strict',
          fontFamily: 'ui-sans-serif, system-ui, sans-serif',
          themeVariables: {
            background: '#0d1117',
            primaryColor: '#1b2129',
            primaryTextColor: '#e6edf3',
            primaryBorderColor: '#46536a',
            lineColor: '#5d6e88',
            secondaryColor: '#21262d',
            tertiaryColor: '#161b22',
          },
        });

        // useId contains colons, which are invalid in the CSS selector mermaid
        // builds from this id — strip to alphanumerics.
        const id = `mmd${reactId.replace(/[^a-zA-Z0-9]/g, '')}`;
        const { svg } = await mermaid.render(id, chart);
        if (!cancelled) setSvg(svg);
      } catch (err) {
        // One bad diagram must not take the whole lesson down.
        console.warn('mermaid render failed:', err);
        if (!cancelled) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [chart, reactId]);

  if (failed) {
    return (
      <div className="diagram-error">
        Diagram failed to render
        <pre>{chart}</pre>
      </div>
    );
  }

  if (!svg) return <div className="mermaid-loading" aria-label="Rendering diagram" />;

  return (
    <div
      className="mermaid-figure"
      // Mermaid renders with securityLevel 'strict', which strips scripts and
      // inline handlers from its own output.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
