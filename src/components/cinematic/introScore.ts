/**
 * The home intro's score, synthesised (no audio files). Times match the animations in scenes.css:
 * first line 0.3s, second line 3.5s, brand 6.9s, close 8.2s.
 * `from` is how far into the intro we already are, in seconds.
 */
export function scoreIntro(ac: BaseAudioContext, out: AudioNode, from = 0) {
  const start = ac.currentTime + 0.05;
  const when = (t: number) => start + Math.max(0, t - from);

  /** A note that swells to `peak` over `attack` seconds, then dies away. */
  function voice(t: number, length: number, peak: number, attack: number, freq: number, type: OscillatorType = 'sine', slideTo?: number) {
    if (t + length <= from) return;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    const a = when(t);
    const end = when(t + length);
    osc.type = type;
    osc.frequency.setValueAtTime(freq, a);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, end);
    gain.gain.setValueAtTime(0.0001, a);
    gain.gain.exponentialRampToValueAtTime(peak, Math.min(a + attack, end - 0.01));
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(gain).connect(out);
    osc.start(a);
    osc.stop(end + 0.05);
  }

  /** Filtered noise sweeping between two pitches: the movement between titles. */
  function whoosh(t: number, length: number, peak: number, low: number, high: number) {
    if (t < from) return;
    const buffer = ac.createBuffer(1, Math.ceil(ac.sampleRate * length), ac.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource();
    const filter = ac.createBiquadFilter();
    const gain = ac.createGain();
    const a = when(t);
    src.buffer = buffer;
    filter.type = 'bandpass';
    filter.Q.value = 1.4;
    filter.frequency.setValueAtTime(low, a);
    filter.frequency.exponentialRampToValueAtTime(high, a + length);
    gain.gain.setValueAtTime(0.0001, a);
    gain.gain.exponentialRampToValueAtTime(peak, a + length * 0.7);
    gain.gain.exponentialRampToValueAtTime(0.0001, a + length);
    src.connect(filter).connect(gain).connect(out);
    src.start(a);
  }

  // Low bed under the two lines (A, with a slightly detuned twin for movement).
  voice(0, 8.4, 0.11, 2.5, 55);
  voice(0, 8.4, 0.05, 3, 110.6, 'triangle');
  voice(0, 8.4, 0.035, 4, 164.8, 'triangle');
  // Each line arrives on a soft bell.
  whoosh(0.1, 1.1, 0.12, 200, 1600);
  voice(0.5, 2.8, 0.07, 0.04, 659.3);
  whoosh(3.0, 0.9, 0.16, 300, 2400);
  voice(3.7, 1.9, 0.07, 0.04, 880);
  // Riser into the brand, then the hit and a major chord.
  whoosh(5.6, 1.35, 0.3, 250, 6000);
  voice(5.6, 1.35, 0.05, 1.3, 110, 'sawtooth', 440);
  voice(6.9, 2.2, 0.45, 0.02, 110, 'sine', 36);
  [220, 277.2, 329.6, 440, 659.3].forEach((f, i) => voice(6.9 + i * 0.05, 2.9, 0.07, 0.08, f, 'triangle'));
  voice(7.1, 2.4, 0.03, 0.3, 1760);
  // The screen closes.
  whoosh(8.2, 0.8, 0.14, 4000, 200);
}
