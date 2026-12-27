/** Plan wording for public pages: it follows the billing switches, so it is right before and after checkout opens. */
import { homePricing } from '@/components/marketing/pricing';

export async function planCopy() {
  const { plans, onSale } = await homePricing();
  const price = (code: string) => (onSale === false ? null : plans.find((p) => p.code === code)?.price ?? null);
  const starter = price('starter');
  const cell = (p: string | null, name: string) => (p ? `${p}/mo (${name})` : 'Not on sale yet');
  return {
    /** A sentence for FAQ answers. */
    sentence: starter ? `Paid plans start at ${starter} a month.` : 'Paid plans are not on sale at the moment.',
    /** Fills the %PLAN_...% markers in blog comparison tables. */
    fill: (text: string) => text
      .replaceAll('%PLAN_STARTER%', cell(starter, 'Starter'))
      .replaceAll('%PLAN_GROWTH%', cell(price('growth'), 'Growth'))
      .replaceAll('%PLAN_BUSINESS%', cell(price('business'), 'Business')),
  };
}
