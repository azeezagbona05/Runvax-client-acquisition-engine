import { describe, it, expect } from 'vitest';
import { coexistenceEnabled, whatsappStudioEnabled } from '@/lib/whatsapp/flag';

describe('WhatsApp switches', () => {
  it('coexistence is off unless exactly switched on, and only on Embedded Signup v5', () => {
    expect(coexistenceEnabled({} as unknown as NodeJS.ProcessEnv)).toBe(false);
    for (const v of ['0', 'true', 'yes', '']) expect(coexistenceEnabled({ WHATSAPP_COEXISTENCE: v } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(coexistenceEnabled({ WHATSAPP_COEXISTENCE: '1' } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(coexistenceEnabled({ WHATSAPP_COEXISTENCE: '1', META_EMBEDDED_SIGNUP_VERSION: 'v5' } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(coexistenceEnabled({ WHATSAPP_COEXISTENCE: '1', META_EMBEDDED_SIGNUP_VERSION: 'v4' } as unknown as NodeJS.ProcessEnv)).toBe(false);
  });
  it('the studio pages need their own switch', () => { expect(whatsappStudioEnabled({} as unknown as NodeJS.ProcessEnv)).toBe(false); expect(whatsappStudioEnabled({ WHATSAPP_STUDIO: '1' } as unknown as NodeJS.ProcessEnv)).toBe(true); });
});
