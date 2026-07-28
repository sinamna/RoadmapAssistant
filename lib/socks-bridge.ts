import net from 'node:net';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * SOCKS5 → HTTP-CONNECT bridge.
 *
 * The Claude Code CLI honours HTTPS_PROXY but its HTTP client cannot speak
 * SOCKS — a `socks5://` URL there fails with "Unsupported protocol". So when the
 * configured proxy is SOCKS, we start a tiny local HTTP proxy that accepts
 * CONNECT and dials out through the SOCKS server, then hand the CLI *that*
 * address instead.
 *
 * Only CONNECT is implemented, which is all HTTPS traffic needs. Nothing is
 * decrypted: bytes are piped verbatim once the tunnel is open.
 */

interface Bridge {
  /** http://127.0.0.1:<port> — what to put in HTTPS_PROXY. */
  url: string;
  port: number;
  close: () => void;
}

const g = globalThis as unknown as { __roadmapAssistantSocksBridge?: Bridge };

/** Parses socks5://host:port (also socks:// and socks5h://). */
export function parseSocks(url: string): { host: string; port: number } | null {
  try {
    const u = new URL(url);
    if (!/^socks5?h?:$/.test(u.protocol)) return null;
    return { host: u.hostname, port: Number(u.port || 1080) };
  } catch {
    return null;
  }
}

/** Opens a SOCKS5 CONNECT tunnel to host:port and resolves with the socket. */
function socksConnect(
  socks: { host: string; port: number },
  host: string,
  port: number,
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(socks.port, socks.host);
    let stage: 'greeting' | 'request' = 'greeting';

    const fail = (msg: string) => {
      sock.destroy();
      reject(new Error(msg));
    };

    sock.once('error', (e) => fail(`SOCKS connect failed: ${e.message}`));

    sock.on('connect', () => {
      // VER=5, NMETHODS=1, METHOD=0 (no authentication)
      sock.write(Buffer.from([0x05, 0x01, 0x00]));
    });

    sock.on('data', (chunk: Buffer) => {
      if (stage === 'greeting') {
        if (chunk.length < 2 || chunk[0] !== 0x05) return fail('bad SOCKS greeting');
        if (chunk[1] !== 0x00) return fail(`SOCKS auth method ${chunk[1]} not supported`);

        // VER=5, CMD=1 (CONNECT), RSV=0, ATYP=3 (domain name)
        const name = Buffer.from(host, 'utf8');
        const req = Buffer.alloc(7 + name.length);
        req[0] = 0x05;
        req[1] = 0x01;
        req[2] = 0x00;
        req[3] = 0x03;
        req[4] = name.length;
        name.copy(req, 5);
        req.writeUInt16BE(port, 5 + name.length);

        stage = 'request';
        sock.write(req);
        return;
      }

      // Reply: VER REP RSV ATYP BND.ADDR BND.PORT — REP 0x00 is success.
      if (chunk.length < 2 || chunk[0] !== 0x05) return fail('bad SOCKS reply');
      if (chunk[1] !== 0x00) return fail(`SOCKS refused (code ${chunk[1]})`);

      sock.removeAllListeners('data');
      sock.removeAllListeners('error');
      resolve(sock);
    });
  });
}

/**
 * Starts (or reuses) the bridge for a SOCKS URL. Cached on globalThis so Next's
 * module reloading doesn't leave a pile of listeners behind.
 */
export async function ensureSocksBridge(socksUrl: string): Promise<Bridge | null> {
  if (g.__roadmapAssistantSocksBridge) return g.__roadmapAssistantSocksBridge;

  const socks = parseSocks(socksUrl);
  if (!socks) return null;

  const server = http.createServer((_req, res) => {
    res.writeHead(405).end('bridge only supports CONNECT');
  });

  server.on('connect', (req, clientSocket, head) => {
    const [host, rawPort] = (req.url ?? '').split(':');
    const port = Number(rawPort || 443);
    if (!host) {
      clientSocket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }

    socksConnect(socks, host, port)
      .then((upstream) => {
        clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head?.length) upstream.write(head);
        upstream.pipe(clientSocket);
        clientSocket.pipe(upstream);

        const drop = () => {
          upstream.destroy();
          clientSocket.destroy();
        };
        upstream.on('error', drop);
        clientSocket.on('error', drop);
      })
      .catch((err: Error) => {
        // Report upstream failure to the CLI rather than hanging its request.
        clientSocket.end(`HTTP/1.1 502 Bad Gateway\r\n\r\n${err.message}`);
      });
  });

  // Bind to loopback on an ephemeral port — nothing outside this machine should
  // be able to use the bridge.
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const port = (server.address() as AddressInfo).port;
  const bridge: Bridge = {
    url: `http://127.0.0.1:${port}`,
    port,
    close: () => server.close(),
  };
  server.unref(); // never hold the process open on the bridge's account

  g.__roadmapAssistantSocksBridge = bridge;
  return bridge;
}

export function currentBridge(): Bridge | null {
  return g.__roadmapAssistantSocksBridge ?? null;
}
