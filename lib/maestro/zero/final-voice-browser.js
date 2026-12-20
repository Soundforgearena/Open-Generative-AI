// Plays and decodes the final (paid) voices the server recorded. Browser only.

/** base64 audio (mp3/wav) -> { samples: Float32Array mono, sampleRate }. */
export async function decodeVoiceAudio(base64) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const ctx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 44100);
  const buf = await ctx.decodeAudioData(bytes.buffer);
  const mono = new Float32Array(buf.length);
  for (let ch = 0; ch < buf.numberOfChannels; ch += 1) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < data.length; i += 1) mono[i] += data[i] / buf.numberOfChannels;
  }
  return { samples: mono, sampleRate: buf.sampleRate };
}

/** Plays base64 audio once. */
export async function playVoiceAudio(base64, mime = 'audio/mpeg') {
  const audio = new Audio(`data:${mime};base64,${base64}`);
  await audio.play();
  return audio;
}

export const newRequestKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
