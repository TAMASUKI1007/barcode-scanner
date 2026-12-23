let audio: AudioContext | null = null;

/** iPhone ではボタンを押した瞬間に準備しないと音が出ない */
export function prepareBeep(): void {
  audio ??= new AudioContext();
  if (audio.state !== 'running') void audio.resume().catch(() => undefined);
}

export function beep(): void {
  if (!audio) return;
  if (audio.state !== 'running') void audio.resume().catch(() => undefined);
  const now = audio.currentTime;
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.frequency.value = 1760;
  volume.gain.setValueAtTime(0.3, now);
  volume.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
  tone.connect(volume).connect(audio.destination);
  tone.start(now);
  tone.stop(now + 0.15);
}
