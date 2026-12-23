/** Meta lets a business send free-form text only for a limited time after the customer last wrote. (24 hours; not yet confirmed against Meta's current docs.) */
export const SERVICE_WINDOW_MS = 24 * 60 * 60_000;
export const windowOpen = (lastInboundAt: Date | null | undefined, now = Date.now()) => !!lastInboundAt && now - lastInboundAt.getTime() < SERVICE_WINDOW_MS;
export const windowClosesAt = (lastInboundAt: Date | null | undefined) => (lastInboundAt ? new Date(lastInboundAt.getTime() + SERVICE_WINDOW_MS) : null);
