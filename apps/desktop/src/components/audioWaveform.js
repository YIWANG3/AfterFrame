// One measurement per seek position. Keep both the loudest transient and
// mean power, including hard-panned sound, with a single pass over the PCM.
export function measureAudio(buffer) {
  const peaks = new Float32Array(160);
  const power = new Float32Array(160);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < peaks.length; i++) {
      const start = Math.floor(i * samples.length / peaks.length);
      const end = Math.floor((i + 1) * samples.length / peaks.length);
      let peak = peaks[i];
      let energy = 0;
      for (let j = start; j < end; j++) {
        const sample = samples[j];
        peak = Math.max(peak, Math.abs(sample));
        energy += sample * sample;
      }
      peaks[i] = peak;
      power[i] += energy / Math.max(1, end - start);
    }
  }
  return { peaks, power };
}

export function peakPath({ peaks }) {
  const max = Math.max(...peaks) || 1;
  return Array.from(peaks, (peak, i) => {
    const height = Math.max(1, Math.round(15 * peak / max));
    return `M${i * 3 + 1.5} ${16 - height}v${2 * height}`;
  }).join("");
}

// Pool the whole timeline again at each display density. RMS gives sustained
// sound its shape. A smaller peak component keeps brief clicks visible.
export function artworkPath({ peaks, power }, count) {
  const stride = peaks.length / count;
  const levels = Array.from({ length: count }, (_, i) => {
    let energy = 0;
    let peak = 0;
    for (let j = i * stride; j < (i + 1) * stride; j++) {
      energy += power[j];
      peak = Math.max(peak, peaks[j]);
    }
    return Math.sqrt(energy / stride) + 0.15 * peak;
  });
  const max = Math.max(...levels) || 1;
  return levels.map((level, i) => {
    const half = Math.round(30 * level / max);
    return `M${(i + 0.5) * 160 / count} ${36 - half}v${2 * half}`;
  }).join("");
}
