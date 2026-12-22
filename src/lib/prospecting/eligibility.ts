/**
 * The pre-launch check for adding prospects to a campaign: how many can really be added, and why the others cannot.
 * Pure: the server supplies what it looked up (duplicates, unsubscribes, bounces, sender), the page supplies what it knows
 * about the selection (no email, not verified). Nothing here sends or writes anything.
 */
export interface PreviewCounts { duplicates: number; optedOut: number; bounced: number; invalid: number; overLimit: number; wouldAdd: number }
export interface SenderInfo { kind: 'personal' | 'org'; address: string | null; ready: boolean }
export interface EligibilityInput {
  /** Prospects the user selected. */
  selected: number;
  /** Selected prospects with no usable email address. */
  withoutEmail: number;
  /** Selected prospects whose email is held back because it is not verified (the user has not chosen to include those). */
  heldUnverified: number;
  /** Addresses sent to the server check (those with an email that are not held back). */
  checked: number;
  preview: PreviewCounts;
  sender: SenderInfo;
}
export interface Eligibility {
  selected: number;
  eligible: number;
  excluded: Array<{ key: string; label: string; count: number }>;
  sender: SenderInfo;
  /** Plain-language reasons the campaign cannot go out as it stands. */
  blockers: string[];
}

export function buildEligibility(i: EligibilityInput): Eligibility {
  const rows: Array<[string, string, number]> = [
    ['no_email', 'No email address found', i.withoutEmail],
    ['unverified', 'Email not verified (held back)', i.heldUnverified],
    ['invalid', 'Not a valid address', i.preview.invalid],
    ['duplicate', 'Already in this campaign', i.preview.duplicates],
    ['opted_out', 'Unsubscribed earlier (suppressed)', i.preview.optedOut],
    ['bounced', 'Bounced earlier (suppressed)', i.preview.bounced],
    ['over_limit', 'Over the campaign size limit', i.preview.overLimit],
  ];
  const excluded = rows.filter(([, , n]) => n > 0).map(([key, label, count]) => ({ key, label, count }));
  const blockers: string[] = [];
  if (!i.sender.ready) blockers.push(i.sender.kind === 'org' ? "The campaign sends from the organization's mailbox, which is not connected." : 'The campaign sends from your own mailbox, which is not set up.');
  if (i.preview.wouldAdd === 0 && i.selected > 0) blockers.push('None of the selected prospects can be added.');
  return { selected: i.selected, eligible: i.preview.wouldAdd, excluded, sender: i.sender, blockers };
}
