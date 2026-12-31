import { useEffect, useState, type PointerEvent } from 'react';
import { clock, titleOf, type ListedTrack } from '../shared/tracks.ts';
import { Cover } from './Cover.tsx';
import { songUrl, type AudioPlayer } from './usePlayer.ts';
import { readWaveform } from './waveform.ts';

const LONGEST = 20 * 60; // seconds. Drawing a whole recorded set would take too much memory

interface Props {
  player: AudioPlayer;
  track: ListedTrack | null; // the one that is open in the player
  skip: number; // seconds
  onPlay: (() => void) | null; // plays the selected track, when no song is open yet
}

export function Player({ player, track, skip, onPlay }: Props) {
  const { audio, playing, toggle, seek } = player;
  const [{ at, length }, setTime] = useState({ at: 0, length: 0 });
  useEffect(() => {
    const update = () => setTime({ at: audio.currentTime, length: Number.isFinite(audio.duration) ? audio.duration : 0 });
    const events = ['timeupdate', 'seeking', 'durationchange', 'emptied'];
    events.forEach((e) => audio.addEventListener(e, update));
    return () => events.forEach((e) => audio.removeEventListener(e, update));
  }, [audio]);

  const jump = (e: PointerEvent) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    seek(((e.clientX - left) / width) * length);
  };
  return (
    // Clicking here leaves the keyboard where it was, so the arrows and Enter keep working in the list.
    <section id="player" aria-label="Player" onMouseDown={(e) => e.preventDefault()}>
      <Cover path={track?.cover ?? null} size="s" />
      <span className="lines">
        <span title={track ? titleOf(track) : undefined}>{track ? titleOf(track) : 'Nothing playing'}</span>
        <span className="dim" title={track?.artist ?? undefined}>{track ? track.artist : 'Double-click a track to play it.'}</span>
      </span>
      <span className="group">
        <button id="skip-back" disabled={!track} title="Left arrow" aria-label={`Back ${skip} seconds`} onClick={() => seek(audio.currentTime - skip)}>{`-${skip}s`}</button>
        <button id="play" className="line" disabled={!track && !onPlay} title="Space" onClick={() => (track ? toggle() : onPlay?.())}>{playing ? 'Pause' : 'Play'}</button>
        <button id="skip-ahead" disabled={!track} title="Right arrow" aria-label={`Ahead ${skip} seconds`} onClick={() => seek(audio.currentTime + skip)}>{`+${skip}s`}</button>
      </span>
      <span className="num dim">{clock(at)}</span>
      <div id="waveform" role="slider" aria-label="Place in the song" aria-valuemin={0} aria-valuemax={Math.round(length)} aria-valuenow={Math.round(at)}
        aria-valuetext={clock(at)} aria-disabled={!track}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          jump(e);
        }}
        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) jump(e); }}>
        {track && <Waveform key={track.id} track={track} played={length ? at / length : 0} />}
      </div>
      <span className="num dim">{clock(length || (track?.length ?? 0))}</span>
    </section>
  );
}

/** A plain line until the song has been read. Must be given a new key for another track. */
function Waveform({ track, played }: { track: ListedTrack; played: number }) {
  const [shape, setShape] = useState('M0 .97H1V1.03H0Z');
  const { id } = track;
  const tooLong = (track.length ?? 0) > LONGEST;
  useEffect(() => {
    if (tooLong) return;
    const reading = new AbortController();
    readWaveform(songUrl(id), reading.signal).then((next) => { if (!reading.signal.aborted) setShape(next); }, () => { /* the line stays */ });
    return () => reading.abort();
  }, [id, tooLong]);
  const box = { viewBox: '0 0 1 2', preserveAspectRatio: 'none', 'aria-hidden': true };
  return (
    <>
      <svg {...box}><path d={shape} /></svg>
      <svg {...box} className="played" style={{ clipPath: `inset(0 ${(1 - played) * 100}% 0 0)` }}><path d={shape} /></svg>
    </>
  );
}
