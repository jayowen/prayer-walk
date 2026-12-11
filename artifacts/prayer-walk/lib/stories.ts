import AsyncStorage from '@react-native-async-storage/async-storage';

// Walker stories: shared from a walk, reviewed by staff, then shown in the
// Stories tab. The server (routes/stories.ts) enforces every rule here too.

/** Must match STORY_GUIDELINES_VERSION on the server. */
export const STORY_GUIDELINES_VERSION = 1;
export const MAX_STORY_LENGTH = 1000;

const ACCEPTED_KEY = 'prayer-walk-story-guidelines-accepted';

export const STORY_GUIDELINES: string[] = [
  'Share what God did: an answered prayer, a conversation, a neighbor you met, or something you sensed while you prayed.',
  "Protect people's privacy. Don't include anyone's full name, address, phone number, health details or other personal information without their permission.",
  'Keep it kind and honest. No hateful, sexual, violent or harassing words, no ads, and no links.',
  "Church staff read every story before it's shared. They may decline a story that doesn't fit these guidelines.",
  'Other walkers can report a story or block its author. A reported story comes down until staff look at it again.',
];

export const REPORT_REASONS: Array<{ value: 'inappropriate' | 'private_info' | 'spam' | 'other'; label: string }> = [
  { value: 'inappropriate', label: 'Offensive or inappropriate' },
  { value: 'private_info', label: "Shares someone's private information" },
  { value: 'spam', label: 'Spam or advertising' },
  { value: 'other', label: 'Something else' },
];

export async function hasAcceptedStoryGuidelines(): Promise<boolean> {
  try {
    const value = await AsyncStorage.getItem(ACCEPTED_KEY);
    return Number(value) >= STORY_GUIDELINES_VERSION;
  } catch {
    return false;
  }
}

export async function acceptStoryGuidelines(): Promise<void> {
  await AsyncStorage.setItem(ACCEPTED_KEY, String(STORY_GUIDELINES_VERSION));
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** "2026-12" -> "December 2026". Anything else comes back unchanged. */
export function formatSharedMonth(value: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(value);
  if (!m) return value;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${month} ${m[1]}` : value;
}

/** First word of a profile name, the same rule the server uses for the label. */
export function firstName(name: string | null | undefined): string | null {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? '';
  const cleaned = first.replace(/[^\p{L}\p{M}'.-]/gu, '');
  return cleaned ? cleaned.slice(0, 30) : null;
}

export type StoryStatus = 'pending' | 'approved' | 'declined' | 'reported';

/** What a walker sees on their own story. */
export function storyStatusLabel(status: StoryStatus | string): string {
  switch (status) {
    case 'pending':
      return 'Waiting for review';
    case 'approved':
      return 'Shared in Stories';
    case 'declined':
      return 'Not shared';
    case 'reported':
      return 'Under review again';
    default:
      return '';
  }
}
