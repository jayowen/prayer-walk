// Guided prayer prompts and curated Bible passages.
//
// The data lives in content/*.json at the repo root. `pnpm run church:apply`
// copies it into lib/content/ here and into the Swift iPhone app
// (artifacts/prayer-walk-ios/PrayerWalk/Resources/Data), so both apps match.
// Edit the files in content/, not the copies.

import promptFile from './content/prompts.json';
import passageFile from './content/passages.json';

export interface PrayerPrompt {
  id: string;
  theme: string;
  title: string;
  body: string;
  scripture?: string;
  scriptureRef?: string;
}

export interface BiblePassage {
  id: string;
  theme: string;
  title: string;
  /** Human-readable reference, e.g. "Psalm 23". */
  ref: string;
}

/** Prompt themes, in the order content/prompts.json lists them. */
export const PROMPT_THEMES: readonly string[] = promptFile.themes;

/** Prompts in guide order. */
export const PRAYER_PROMPTS: PrayerPrompt[] = promptFile.prompts;

/** Passage themes in first-seen order. */
export const PASSAGE_THEMES: readonly string[] = passageFile.themes;

/** Passages in source order. */
export const BIBLE_PASSAGES: BiblePassage[] = passageFile.passages;
