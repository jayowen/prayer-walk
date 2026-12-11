// Optional read-aloud recordings, the same files as the Swift iPhone app.
// There is no device text-to-speech: without a recording nothing plays, and
// the read-aloud button for that prompt or passage is hidden.
//
// To add recordings, put .m4a files in assets/audio/ named after the prompt id
// (content/prompts.json) or passage id (content/passages.json), then list each
// one below. Metro bundles every file named here, and fails the build if a
// listed file is missing, so only list files that exist:
//
//   export const PROMPT_RECORDINGS: Record<string, number> = {
//     'salvation': require('../assets/audio/prompt-salvation.m4a'),
//   };
//
//   export const PASSAGE_RECORDINGS: Record<string, number> = {
//     'ps23': require('../assets/audio/passage-ps23.m4a'),
//   };
//
// Use only recordings you have the rights to, of the same Bible translation
// the app shows (scripture.translation in church.json).

export const PROMPT_RECORDINGS: Record<string, number> = {};

export const PASSAGE_RECORDINGS: Record<string, number> = {};

export type RecordingKind = 'prompt' | 'passage';

export function recordingFor(kind: RecordingKind, id: string): number | undefined {
  return kind === 'prompt' ? PROMPT_RECORDINGS[id] : PASSAGE_RECORDINGS[id];
}

/** True when a bundled recording exists, so a read-aloud button can show. */
export function hasRecording(kind: RecordingKind, id: string | null | undefined): boolean {
  if (!id) return false;
  return recordingFor(kind, id) != null;
}
