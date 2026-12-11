// Scripture text for the Passages tab.
//
// Bundled with the app on purpose: the passage reader has to work with no
// signal (people walk neighbourhoods with bad reception). The text lives in
// content/passage-text.json at the repo root (copied here by
// `pnpm run church:apply`), the same file the Swift iPhone app bundles. If you
// switch to a copyrighted translation, check its publisher's quotation limits
// and put the required notice in scripture.notice in church.json.

import { churchConfig } from '@workspace/church-config';
import textFile from './content/passage-text.json';

/** Translation name from church.json, e.g. "Berean Standard Bible (BSB)". */
export const PASSAGE_TRANSLATION: string = churchConfig.scripture.translation;

export const PASSAGE_TEXT: Record<string, string> = textFile.text;

/** The translation's notice, shown with the passages and in Privacy & Legal. */
export const PASSAGE_COPYRIGHT: string = churchConfig.scripture.notice;
