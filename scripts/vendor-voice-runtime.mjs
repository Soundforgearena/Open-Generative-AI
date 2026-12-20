// Copies the ONNX WebAssembly runtime that Maestro's free in-browser voices
// (public/vendor/kokoro/kokoro.web.js) need into public/, so the browser loads
// it from this site instead of a third-party CDN. Runs before every build
// (npm "prebuild"/"predev"); the copies are git-ignored. The version is pinned
// in package.json to the one bundled inside kokoro.web.js (kokoro-js 1.2.1).
import { copyFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const from = path.join(root, 'node_modules', 'onnxruntime-web', 'dist');
const to = path.join(root, 'public', 'vendor', 'kokoro');
const FILES = ['ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm'];

try {
  await mkdir(to, { recursive: true });
  for (const f of FILES) {
    await stat(path.join(from, f));
    await copyFile(path.join(from, f), path.join(to, f));
  }
  console.log('voice runtime copied to public/vendor/kokoro');
} catch (err) {
  // Never fail the build: without it, Maestro falls back to cartoon voices.
  console.warn(`voice runtime not copied (${err.code || err.message}); Maestro previews will use cartoon voices`);
}
