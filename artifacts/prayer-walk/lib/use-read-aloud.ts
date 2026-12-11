import { useCallback, useEffect, useRef, useState } from 'react';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { recordingFor, type RecordingKind } from './recordings';

export { hasRecording, type RecordingKind } from './recordings';

let audioModeSet = false;
async function ensureAudioMode() {
  if (audioModeSet) return;
  audioModeSet = true;
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: 'duckOthers',
      allowsRecording: false,
      shouldPlayInBackground: false,
      shouldRouteThroughEarpiece: false,
    });
  } catch {
    audioModeSet = false;
  }
}

/**
 * Read-aloud from the optional bundled recordings (lib/recordings.ts),
 * matching the iPhone app's SpeechService: one recording at a time, nothing
 * plays without a file. Screens hide the button when hasRecording() is false.
 * Call stop() on filter change, page change, close, tab blur and Back.
 */
export function useReadAloud() {
  const playerRef = useRef<AudioPlayer | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  const stop = useCallback(() => {
    const p = playerRef.current;
    playerRef.current = null;
    if (p) {
      try {
        p.pause();
        p.remove();
      } catch {
        // already released
      }
    }
    setSpeakingId(null);
  }, []);

  const speak = useCallback(
    (kind: RecordingKind, id: string) => {
      stop();
      const source = recordingFor(kind, id);
      if (source == null) return;
      void ensureAudioMode();
      const p = createAudioPlayer(source);
      playerRef.current = p;
      p.addListener('playbackStatusUpdate', (status) => {
        if (status.didJustFinish && playerRef.current === p) stop();
      });
      p.play();
      setSpeakingId(id);
    },
    [stop],
  );

  const toggle = useCallback(
    (kind: RecordingKind, id: string) => {
      if (speakingId !== null) stop();
      else speak(kind, id);
    },
    [speakingId, speak, stop],
  );

  useEffect(() => stop, [stop]);

  return { isSpeaking: speakingId !== null, speakingId, speak, stop, toggle };
}
