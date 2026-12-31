/** Problems a tool reports to the assistant. The message is written for the model to act on or repeat; nothing internal goes in it. */
export type ErrorCategory = 'invalid_input' | 'not_found' | 'forbidden' | 'org_required' | 'org_unavailable' | 'plan_restricted' | 'conflict' | 'rate_limited' | 'timeout' | 'not_connected' | 'unavailable' | 'internal';
export class ToolError extends Error { constructor(public category: ErrorCategory, message: string) { super(message); } }

export function fromStatus(status: number, message: string): ToolError {
  return new ToolError(status === 404 ? 'not_found' : status === 403 ? 'forbidden' : status === 402 ? 'plan_restricted' : status === 409 ? 'conflict' : status === 429 ? 'rate_limited' : status < 500 ? 'invalid_input' : 'internal', status < 500 ? message : 'RUNVAX could not complete that request.');
}
