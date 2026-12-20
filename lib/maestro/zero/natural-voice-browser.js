// Loads the free Kokoro voice model in the creator's browser and speaks
// lines with it. The engine script is served from this site
// (/vendor/kokoro/kokoro.web.js, Apache-2.0, plus its MIT ONNX runtime); the
// model downloads once from Hugging Face (about 90 MB) and the browser caches it.

import { KOKORO_MODEL, KOKORO_SAMPLE_RATE } from '../voices.js';

let loading = null;

// A real dynamic import of a URL, hidden from the bundler.
const importUrl = (url) => new Function('u', 'return import(u)')(url);

/** Resolves the loaded model. onProgress({ loaded, total }) while downloading. */
export function loadNaturalVoices(onProgress = () => {}) {
  if (!loading) {
    loading = (async () => {
      const { KokoroTTS, env } = await importUrl('/vendor/kokoro/kokoro.web.js');
      // The WebAssembly runtime is served from this site too (see
      // scripts/vendor-voice-runtime.mjs), not from a CDN.
      env.wasmPaths = '/vendor/kokoro/';
      const files = new Map();
      return KokoroTTS.from_pretrained(KOKORO_MODEL, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: (p) => {
          if (p?.status !== 'progress' || !p.file) return;
          files.set(p.file, { loaded: p.loaded || 0, total: p.total || 0 });
          let loaded = 0;
          let total = 0;
          for (const f of files.values()) { loaded += f.loaded; total += f.total; }
          onProgress({ loaded, total });
        },
      });
    })().catch((err) => {
      loading = null;
      throw err;
    });
  }
  return loading;
}

/** Speaks one line; returns { samples: Float32Array, sampleRate }. */
export async function speakNatural(tts, text, { voice, speed = 1 } = {}) {
  const audio = await tts.generate(String(text || '').slice(0, 500), { voice, speed });
  return { samples: audio.audio, sampleRate: audio.sampling_rate || KOKORO_SAMPLE_RATE };
}
