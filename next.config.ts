import type { NextConfig } from 'next';

const config: NextConfig = {
  // The Agent SDK ships a native binary and spawns it; it must stay external
  // rather than being traced/bundled into the server build.
  serverExternalPackages: ['@anthropic-ai/claude-agent-sdk'],
  // There is a lockfile in a parent directory; pin the root so Turbopack doesn't
  // infer ~/Documents as the workspace.
  turbopack: { root: import.meta.dirname },
};

export default config;
