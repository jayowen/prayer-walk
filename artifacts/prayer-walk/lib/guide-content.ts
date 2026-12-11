// The Prayer Walking Guide. The text lives in content/guide.json at the repo
// root (copied here as lib/content/guide.json by `pnpm run church:apply`), the
// same file the iPhone app bundles. Edit it there, not here.
import guide from './content/guide.json';

export type GuideWalk = { name: string; text: string };

export type Guide = {
  title: string;
  intro: string;
  verse: string;
  verseRef: string;
  promise: string;
  appLine: string;
  whatToPray: string;
  walks: GuideWalk[];
};

export const GUIDE: Guide = guide as Guide;
