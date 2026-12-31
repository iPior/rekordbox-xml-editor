import { useCallback, useEffect, useMemo, useState } from 'react';
import { inboxFile } from '../shared/library.ts';

export function songUrl(id: string) {
  const file = inboxFile(id);
  return file ? `song://inbox/${encodeURIComponent(file)}` : `song://track/${encodeURIComponent(id)}`;
}

const PROBLEMS: Record<number, string> = {
  404: 'The file of this song was not found. Is its drive connected?',
  415: 'Only MP3, FLAC, WAV and M4A files can be played.',
};

/** Plays one song at a time. */
export function usePlayer(say: (text: string, bad?: boolean) => void) {
  const [audio] = useState(() => new Audio());
  const [id, setId] = useState<string | null>(null); // the track that is open in the player
  const [playing, setPlaying] = useState(false);

  const stop = useCallback(() => {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    setId(null);
  }, [audio]);

  const resume = useCallback(() => { audio.play().catch(() => { /* the error event tells what is wrong */ }); }, [audio]);

  /** `place` says where to start, from how long the song is. Both are in seconds. */
  const play = useCallback((next: string, place: (length: number) => number) => {
    audio.src = songUrl(next);
    audio.onloadedmetadata = () => {
      const at = place(audio.duration);
      if (at > 0 && at < audio.duration) audio.currentTime = at;
    };
    setId(next);
    resume();
  }, [audio, resume]);

  const toggle = useCallback(() => (audio.paused ? resume() : audio.pause()), [audio, resume]);
  const seek = useCallback((to: number) => {
    if (Number.isFinite(audio.duration)) audio.currentTime = Math.max(0, Math.min(audio.duration, to));
  }, [audio]);

  useEffect(() => {
    const update = () => setPlaying(!audio.paused);
    const onError = async () => {
      const { src } = audio;
      const { status } = await fetch(src, { method: 'HEAD' });
      if (audio.src !== src) return; // another song was started in the meantime
      stop();
      say(PROBLEMS[status] ?? 'This song can\'t be played. Its file may be damaged.', true);
    };
    const failed = () => void onError();
    const events = ['play', 'pause', 'emptied'];
    events.forEach((e) => audio.addEventListener(e, update));
    audio.addEventListener('error', failed);
    return () => {
      events.forEach((e) => audio.removeEventListener(e, update));
      audio.removeEventListener('error', failed);
    };
  }, [audio, say, stop]);

  return useMemo(() => ({ audio, id, playing, play, toggle, seek, stop }), [audio, id, playing, play, toggle, seek, stop]);
}

export type AudioPlayer = ReturnType<typeof usePlayer>;
