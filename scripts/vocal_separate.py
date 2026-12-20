"""Lead-vocal separation for lip sync and lyric timing.

Lip-sync models track the voice far better without the beat: fed the full
mix they move the mouth on kicks, snares and 808s. This pulls the lead vocal
out of a stereo mix with the MDX-Net vocal model Kim_Vocal_2 (UVR), on CPU,
with the onnxruntime and numpy that faster-whisper already installs.

Usage: vocal_separate.py MODEL.onnx IN.f32 OUT.f32
IN/OUT are raw interleaved stereo float32 at 44.1 kHz (ffmpeg -f f32le).
Prints one JSON line: {"ok": true, "seconds": ...}.

Model contract (UVR model data for Kim_Vocal_2): n_fft 7680, hop 1024,
3072 frequency bins, 256 frames per chunk, input/output
[batch, 4, 3072, 256] = (L re, L im, R re, R im); level compensation 1.009.
The STFT matches torch.stft(center=True, reflect padding, periodic Hann).
"""

import json
import os
import sys
import time

import numpy as np
import onnxruntime as ort

N_FFT = 7680
HOP = 1024
DIM_F = 3072
DIM_T = 256
CHUNK = HOP * (DIM_T - 1)
TRIM = N_FFT // 2
GEN = CHUNK - 2 * TRIM
COMPENSATE = 1.009
WINDOW = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(N_FFT) / N_FFT)).astype(np.float64)


def stft(chunk):
    """chunk [2, CHUNK] -> model input [4, DIM_F, DIM_T]."""
    padded = np.pad(chunk, ((0, 0), (TRIM, TRIM)), mode="reflect")
    idx = np.arange(DIM_T)[:, None] * HOP + np.arange(N_FFT)[None, :]
    frames = padded[:, idx] * WINDOW  # [2, T, N_FFT]
    spec = np.fft.rfft(frames, axis=-1)[:, :, :DIM_F]  # [2, T, F]
    spec = spec.transpose(0, 2, 1)  # [2, F, T]
    out = np.empty((4, DIM_F, DIM_T), dtype=np.float32)
    out[0], out[1] = spec[0].real, spec[0].imag
    out[2], out[3] = spec[1].real, spec[1].imag
    return out


def istft(spec):
    """model output [4, DIM_F, DIM_T] -> [2, CHUNK]."""
    bins = N_FFT // 2 + 1
    full = np.zeros((2, DIM_T, bins), dtype=np.complex128)
    full[0, :, :DIM_F] = (spec[0] + 1j * spec[1]).T
    full[1, :, :DIM_F] = (spec[2] + 1j * spec[3]).T
    frames = np.fft.irfft(full, n=N_FFT, axis=-1) * WINDOW  # [2, T, N_FFT]
    total = CHUNK + N_FFT
    acc = np.zeros((2, total))
    norm = np.zeros(total)
    for t in range(DIM_T):
        o = t * HOP
        acc[:, o:o + N_FFT] += frames[:, t]
        norm[o:o + N_FFT] += WINDOW ** 2
    acc = acc[:, TRIM:TRIM + CHUNK]
    norm = norm[TRIM:TRIM + CHUNK]
    return np.where(norm > 1e-11, acc / np.maximum(norm, 1e-11), 0.0)


def separate(session, mix):
    """mix [2, n] -> vocals [2, n]."""
    n = mix.shape[1]
    pad = GEN - (n % GEN)
    padded = np.concatenate([np.zeros((2, TRIM)), mix, np.zeros((2, pad + TRIM))], axis=1)
    out = np.zeros((2, n + pad))
    name = session.get_inputs()[0].name
    for i in range(0, n + pad, GEN):
        spec = stft(padded[:, i:i + CHUNK])
        voice = session.run(None, {name: spec[None]})[0][0]
        wave = istft(voice)
        out[:, i:i + GEN] = wave[:, TRIM:TRIM + GEN] * COMPENSATE
    return out[:, :n]


def main():
    model, src, dst = sys.argv[1:4]
    started = time.time()
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = int(os.environ.get("VOCAL_SEPARATION_THREADS", "2"))
    session = ort.InferenceSession(model, sess_options=opts, providers=["CPUExecutionProvider"])
    raw = np.fromfile(src, dtype=np.float32)
    mix = raw[: raw.size - raw.size % 2].reshape(-1, 2).T.astype(np.float64)
    vocals = separate(session, mix)
    np.clip(vocals, -1.0, 1.0).T.astype(np.float32).tofile(dst)
    print(json.dumps({"ok": True, "seconds": round(mix.shape[1] / 44100, 2), "took": round(time.time() - started, 1)}))


if __name__ == "__main__":
    main()
