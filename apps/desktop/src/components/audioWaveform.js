// One vertical stroke per time bucket. Take the peak across channels so
// a hard-panned track still gets a waveform. Silence keeps a hairline.
export function peakPath(buffer) {
  const peaks = new Float32Array(160);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < peaks.length; i++) {
      const end = Math.floor((i + 1) * samples.length / peaks.length);
      let peak = peaks[i];
      for (let j = Math.floor(i * samples.length / peaks.length); j < end; j++) {
        peak = Math.max(peak, Math.abs(samples[j]));
      }
      peaks[i] = peak;
    }
  }
  const max = Math.max(...peaks) || 1;
  return Array.from(peaks, (peak, i) => {
    const height = Math.max(1, Math.round(15 * peak / max));
    return `M${i * 3 + 1.5} ${16 - height}v${2 * height}`;
  }).join("");
}
