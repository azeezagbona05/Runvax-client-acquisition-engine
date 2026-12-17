import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { classify, violations } from '../../scripts/tenant/route-guards.mjs';

const ROOT = path.resolve(__dirname, '../..');

describe('API route guards (tripwire)', () => {
  it('every route has a guard or a documented public reason; admin routes use an admin guard; cron routes use guardCron', () => {
    const rows = classify(ROOT);
    expect(rows.length).toBeGreaterThan(200);
    expect(violations(rows)).toEqual([]);
  });

  it('the checker itself catches an unguarded, an unguarded admin and an unguarded cron route', () => {
    const mk = (route: string, guards: string[] = []) => ({ route, methods: ['GET'], guards, publicReason: null });
    expect(violations([mk('src/app/api/leaks/route.ts')])).toHaveLength(1);
    expect(violations([mk('src/app/api/admin/x/route.ts', ['user'])])).toHaveLength(1);
    expect(violations([mk('src/app/api/cron/x/route.ts', ['user'])])).toHaveLength(1);
    expect(violations([mk('src/app/api/ok/route.ts', ['user'])])).toHaveLength(0);
  });
});
