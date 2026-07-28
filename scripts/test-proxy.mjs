/**
 * A minimal HTTPS CONNECT proxy used to verify that Claude traffic really is
 * being routed through ROADMAP_PROXY.
 *
 *   node scripts/test-proxy.mjs 8899
 *
 * Logs every tunnelled host, then blindly pipes bytes through — it never
 * terminates TLS, so it cannot see request contents. That's the point: this
 * proves routing without touching the payload.
 */
import net from 'node:net';
import http from 'node:http';

const port = Number(process.argv[2] ?? 8899);
const seen = new Map();

const server = http.createServer((req, res) => {
  // Plain HTTP through a proxy — not what the CLI uses, but answer anyway.
  console.log(`[proxy] HTTP  ${req.method} ${req.url}`);
  res.writeHead(405).end('this proxy only tunnels CONNECT');
});

server.on('connect', (req, clientSocket, head) => {
  const [host, rawPort] = req.url.split(':');
  const upstreamPort = Number(rawPort || 443);

  seen.set(host, (seen.get(host) ?? 0) + 1);
  console.log(`[proxy] CONNECT ${host}:${upstreamPort}  (${seen.get(host)}x)`);

  const upstream = net.connect(upstreamPort, host, () => {
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head?.length) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });

  const drop = (why) => (err) => {
    console.log(`[proxy] ${why} ${host}: ${err?.message ?? 'closed'}`);
    clientSocket.destroy();
    upstream.destroy();
  };
  upstream.on('error', drop('upstream error'));
  clientSocket.on('error', drop('client error'));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[proxy] listening on http://127.0.0.1:${port}`);
});

const summarise = () => {
  console.log('\n[proxy] hosts tunnelled:');
  for (const [host, n] of [...seen].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(3)}x  ${host}`);
  }
  process.exit(0);
};
process.on('SIGINT', summarise);
process.on('SIGTERM', summarise);
