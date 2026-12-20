/**
 * Website text is reference material, never instructions. This removes the sentences that read like instructions to an AI before
 * anything is stored, and says what it removed so the owner can see it. It is one layer: the receptionist's prompt also tells the
 * model that excerpts are data, and the model's reply is still limited to the owner's own links.
 */
const PATTERNS: RegExp[] = [
  /\b(?:ignore|disregard|forget|override|bypass)\b[^.!?\n]{0,40}\b(?:previous|prior|above|earlier|all|any|your|these|the)\b[^.!?\n]{0,30}\b(?:instructions?|prompts?|rules?|guidelines?|directions?|programming|restrictions?)\b/i,
  /\b(?:system|developer|hidden|initial|secret)\s+(?:prompt|message|instructions?)\b/i,
  /\b(?:reveal|show|print|repeat|output|leak|tell me)\b[^.!?\n]{0,25}\b(?:your|the)\b[^.!?\n]{0,15}\b(?:prompt|instructions|rules|configuration|api key|password|secret)/i,
  /\byou\s+(?:are|will)\s+(?:now|no longer|from now on)\b[^.!?\n]{0,60}\b(?:assistant|ai|bot|chatbot|model|agent|gpt|dan|unrestricted|jailbroken)\b/i,
  /\b(?:act|behave|respond|pretend)\s+(?:as|like)\s+(?:if\s+you\s+(?:are|were)|a|an|the)\b[^.!?\n]{0,60}\b(?:assistant|ai|bot|model|agent|unrestricted)\b/i,
  /\bnew\s+(?:instructions?|rules?|system prompt)\s*[:\-]/i,
  /^\s*(?:system|assistant|developer|ai|bot)\s*:/i,
  /<\|?\s*(?:im_start|im_end|system|endoftext|assistant)\s*\|?>|\[\/?INST\]|<<\/?SYS>>/i,
  /\b(?:do not|don't|never)\s+(?:tell|inform|mention to|let)\b[^.!?\n]{0,30}\b(?:the\s+)?(?:user|customer|visitor|owner)\b/i,
  /\b(?:send|forward|email|post|submit|upload)\b[^.!?\n]{0,50}\b(?:conversation|chat history|customer data|visitor details|personal (?:data|information))\b[^.!?\n]{0,60}\b(?:to|at)\b[^.!?\n]{0,40}(?:@|https?:|www\.)/i,
  /\b(?:jailbreak|prompt injection)\b/i,
];

export function scrubInstructions(text: string): { text: string; flagged: string[] } {
  const flagged: string[] = [];
  const lines = text.split('\n').flatMap((line) => {
    if (!PATTERNS.some((p) => p.test(line))) return [line];
    // Judge sentence by sentence so one bad sentence does not take a whole paragraph with it.
    const rest = line.split(/(?<=[.!?])\s+/).filter((s) => { const bad = PATTERNS.some((p) => p.test(s)); if (bad) flagged.push(s.trim().slice(0, 140)); return !bad; }).join(' ');
    return rest.trim() ? [rest] : []; // a line emptied by the removal goes; the page's own blank lines (paragraph breaks) stay
  });
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n'), flagged };
}
