import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let saved: Record<string, unknown> | null = null;
const createTransport = vi.fn((_options: unknown) => ({ verify: async () => true, sendMail: async () => ({}) }));
vi.mock('nodemailer', () => ({ default: { createTransport: (o: unknown) => createTransport(o) } }));
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1', email: 'me@example.com' } }) }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@/lib/prisma', () => ({ prisma: { userSettings: { findUnique: async () => saved } } }));

import { POST } from '@/app/api/user/smtp-test/route';

beforeEach(() => {
  saved = null;
  createTransport.mockClear();
  vi.stubEnv('SMTP_HOST', 'smtp.platform.test');
  vi.stubEnv('SMTP_USER', 'platform@platform.test');
  vi.stubEnv('SMTP_PASS', 'platform-password');
});
afterEach(() => vi.unstubAllEnvs());

describe('SMTP test never lends out the platform login', () => {
  const partial: Array<[string, Record<string, unknown> | null]> = [
    ['nothing saved', null],
    ['only a server', { smtpHost: 'mail.someone-else.test' }],
    ['a server and login but no password', { smtpHost: 'mail.someone-else.test', smtpUser: 'a@someone-else.test' }],
    ['a server and password but no login', { smtpHost: 'mail.someone-else.test', smtpPass: 'x' }],
    ['a login and password but no server', { smtpUser: 'a@someone-else.test', smtpPass: 'x' }],
    ['blank values', { smtpHost: 'mail.someone-else.test', smtpUser: '', smtpPass: '' }],
  ];
  it.each(partial)('%s: refuses without opening a connection', async (_name, settings) => {
    saved = settings;
    const res = await POST();
    expect(res.status).toBe(400);
    expect(createTransport).not.toHaveBeenCalled();
  });

  it('uses only the person\'s own complete settings', async () => {
    saved = { smtpHost: 'mail.mine.test', smtpPort: 465, smtpUser: 'a@mine.test', smtpPass: 'my-password' };
    const res = await POST();
    expect(res.status).toBe(200);
    expect(createTransport).toHaveBeenCalledWith({ host: 'mail.mine.test', port: 465, secure: true, auth: { user: 'a@mine.test', pass: 'my-password' } });
  });

  it('refuses a private server address in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    saved = { smtpHost: '127.0.0.1', smtpUser: 'a@mine.test', smtpPass: 'my-password' };
    expect((await POST()).status).toBe(400);
    expect(createTransport).not.toHaveBeenCalled();
  });
});
