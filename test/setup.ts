import { vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { migrate, setDbClient } from '../src/db.js';

// Runs once per test file, before that file's own imports are evaluated —
// several modules (session.ts) read env vars at module load time and throw
// or misbehave if they're missing, so these must be set here rather than in
// individual test files.
process.env.SESSION_SECRET ??= 'test-session-secret-at-least-32-characters-long';
process.env.APP_API_SECRET ??= 'test-app-api-secret';

// A fresh in-process Postgres per test file (tests within a file share it,
// so they clear the tables they use). int8 parsed to numbers, as pg.ts does.
setDbClient(new PGlite({ parsers: { 20: (v: string) => Number(v) } }));
await migrate();

// No DNS in tests: hostnames the tests make up (pds.example) count as
// public, while IP literals and localhost keep the real rules.
// publicHost.test.ts tests the real module.
vi.mock('../src/utils/publicHost.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/publicHost.js')>();
  const net = await import('node:net');
  return {
    ...actual,
    isPrivateHost: async (hostname: string) => {
      const bare = hostname.replace(/^\[|\]$/g, '');
      if (net.isIP(bare) || bare === 'localhost' || bare.endsWith('.localhost')) return actual.isPrivateHost(hostname);
      return /\.(internal|local)$/.test(bare);
    },
  };
});
