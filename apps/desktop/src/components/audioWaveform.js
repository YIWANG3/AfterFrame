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

// Width, pitch and the left edge of each stroke are in physical pixels.
// Center the group, then round the edges, so a one-pixel line never straddles
// two columns. Wide players spread all 160 samples across the seek range.
export function waveformPath({ peaks, power }, width, scale, artwork) {
  const stroke = Math.max(1, Math.round(scale));
  const pitch = Math.max(stroke + 1, Math.round((artwork && width < 56 * scale ? 3 : 5) * scale));
  const count = Math.min(peaks.length, Math.max(1, Math.floor(width / pitch)));
  const step = Math.max(pitch, width / peaks.length);
  const left = (width - (count - 1) * step - stroke) / 2;
  const middle = artwork ? 36 : 16;

  // Combine adjacent time buckets without dropping transients. The cover
  // mixes RMS and attack, while the seek bar always shows the loudest peak.
  const levels = Array.from({ length: count }, (_, i) => {
    const start = Math.round(i * peaks.length / count);
    const end = Math.round((i + 1) * peaks.length / count);
    let energy = 0;
    let peak = 0;
    for (let j = start; j < end; j++) {
      energy += power[j];
      peak = Math.max(peak, peaks[j]);
    }
    return artwork ? Math.sqrt(energy / (end - start)) + 0.15 * peak : peak;
  });
  const max = Math.max(...levels) || 1;
  const d = levels.map((level, i) => {
    const x = Math.round(left + i * step) + stroke / 2;
    const half = artwork ? Math.round(30 * level / max) : Math.max(1, Math.round(15 * level / max));
    return `M${x} ${middle - half}v${2 * half}`;
  }).join("");
  return { d, strokeWidth: stroke / scale };
}
