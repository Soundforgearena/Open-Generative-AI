# syntax=docker/dockerfile:1

# ---------------------------------------------------------------- deps
# Dependencies are installed in their own stage so this layer is only
# rebuilt when package.json or the lockfile changes, not on every commit.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ---------------------------------------------------------------- builder
FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

# Next.js inlines NEXT_PUBLIC_* values into the compiled output at build time,
# not at container start, so Railway must pass these in as build arguments
# (Railway forwards service variables of the same name automatically when a
# Dockerfile declares them with ARG). Without this, the client bundle ships
# with these permanently undefined even though the running container has them.
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_DEMO_MODE
ARG NEXT_PUBLIC_GOOGLE_CLIENT_ID
ARG NEXT_PUBLIC_DROPBOX_APP_KEY
# Maestro page switch: set to "on" only on the Maestro staging service.
ARG NEXT_PUBLIC_CINEX_MAESTRO
ARG NEXT_PUBLIC_CINEX_MAESTRO_DIRECTOR
ARG NEXT_PUBLIC_CINEX_MAESTRO_LOOKS
ARG NEXT_PUBLIC_CINEX_MAESTRO_STUDIO
ARG NEXT_PUBLIC_CINEX_MAESTRO_VOICES
ENV NEXT_PUBLIC_SUPABASE_URL=${NEXT_PUBLIC_SUPABASE_URL}
ENV NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}
ENV NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL}
ENV NEXT_PUBLIC_APP_URL=${NEXT_PUBLIC_APP_URL}
ENV NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=${NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY}
ENV NEXT_PUBLIC_DEMO_MODE=${NEXT_PUBLIC_DEMO_MODE}
ENV NEXT_PUBLIC_GOOGLE_CLIENT_ID=${NEXT_PUBLIC_GOOGLE_CLIENT_ID}
ENV NEXT_PUBLIC_DROPBOX_APP_KEY=${NEXT_PUBLIC_DROPBOX_APP_KEY}
ENV NEXT_PUBLIC_CINEX_MAESTRO=${NEXT_PUBLIC_CINEX_MAESTRO}
ENV NEXT_PUBLIC_CINEX_MAESTRO_DIRECTOR=${NEXT_PUBLIC_CINEX_MAESTRO_DIRECTOR}
ENV NEXT_PUBLIC_CINEX_MAESTRO_LOOKS=${NEXT_PUBLIC_CINEX_MAESTRO_LOOKS}
ENV NEXT_PUBLIC_CINEX_MAESTRO_STUDIO=${NEXT_PUBLIC_CINEX_MAESTRO_STUDIO}
ENV NEXT_PUBLIC_CINEX_MAESTRO_VOICES=${NEXT_PUBLIC_CINEX_MAESTRO_VOICES}

RUN npm run build

# ---------------------------------------------------------------- lyrics
# Animated lyrics on music videos: HyperFrames (Apache 2.0), the lyric fonts
# and the headless Chrome it draws with, pinned and kept apart from the app.
FROM node:22-bookworm-slim AS lyrics
WORKDIR /opt/lyrics
COPY render/lyrics/ ./
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl unzip \
  && rm -rf /var/lib/apt/lists/* \
  && npm ci --omit=dev --ignore-scripts
ARG LYRIC_CHROME_VERSION=150.0.7871.124
ARG LYRIC_CHROME_SHA256=98de0bcdc661d14b2fc122ae99a27df35d47e464e8d38a4a5e01f81a4ce295c2
RUN curl -fsSL -o /tmp/chrome.zip "https://storage.googleapis.com/chrome-for-testing-public/${LYRIC_CHROME_VERSION}/linux64/chrome-headless-shell-linux64.zip" \
  && echo "${LYRIC_CHROME_SHA256}  /tmp/chrome.zip" | sha256sum -c - \
  && unzip -q /tmp/chrome.zip -d /opt/lyrics \
  && ln -s chrome-headless-shell-linux64/chrome-headless-shell /opt/lyrics/chrome-headless-shell \
  && rm /tmp/chrome.zip

# ---------------------------------------------------------------- runner
# next.config.mjs sets output: 'standalone', so the build emits a minimal
# server bundled with only the modules it actually traced. The runner stage
# therefore ships no package.json, no npm install and no dev dependencies.
# Debian (glibc) rather than Alpine: the lyric-timing model's runtime ships
# only glibc builds.
FROM node:22-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# The standalone server binds to HOSTNAME; it must be 0.0.0.0 to be reachable
# from outside the container. PORT is overridden by the platform at runtime.
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

# ffmpeg renders the finished video (scenes joined, soundtrack, watermark)
# and cuts song slices. Python runs the lyric-timing model.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg python3 python3-venv ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Lyric timing: faster-whisper with the "small" model baked into the image,
# so timing never depends on a download at request time.
RUN python3 -m venv /opt/whisper/venv \
  && /opt/whisper/venv/bin/pip install --no-cache-dir faster-whisper==1.2.1 \
  && /opt/whisper/venv/bin/python -c "from faster_whisper import download_model; download_model('small', output_dir='/opt/whisper/small')" \
  && test -f /opt/whisper/small/model.bin
ENV LYRIC_TIMING_PYTHON=/opt/whisper/venv/bin/python
ENV LYRIC_TIMING_MODEL_DIR=/opt/whisper/small

# Lead-vocal separation for lip sync (scripts/vocal_separate.py): the
# MDX-Net vocal model Kim_Vocal_2 (UVR), pinned to one Hugging Face revision
# and checked by hash. Runs on the onnxruntime + numpy that faster-whisper
# already installed in the venv above.
ARG VOCAL_MODEL_URL=https://huggingface.co/seanghay/uvr_models/resolve/6f4fc0cfb0717c9033ffed12471a53008f145b20/Kim_Vocal_2.onnx
ARG VOCAL_MODEL_SHA256=ce74ef3b6a6024ce44211a07be9cf8bc6d87728cc852a68ab34eb8e58cde9c8b
RUN mkdir -p /opt/vocals \
  && /opt/whisper/venv/bin/python -c "import urllib.request; urllib.request.urlretrieve('${VOCAL_MODEL_URL}', '/opt/vocals/Kim_Vocal_2.onnx')" \
  && echo "${VOCAL_MODEL_SHA256}  /opt/vocals/Kim_Vocal_2.onnx" | sha256sum -c - \
  && /opt/whisper/venv/bin/python -c "import onnxruntime, numpy; onnxruntime.InferenceSession('/opt/vocals/Kim_Vocal_2.onnx', providers=['CPUExecutionProvider'])"
ENV VOCAL_SEPARATION_MODEL=/opt/vocals/Kim_Vocal_2.onnx

# Animated lyrics: the renderer built above plus the system libraries its
# Chrome needs.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    libasound2 libatk-bridge2.0-0 libatk1.0-0 libatspi2.0-0 libdbus-1-3 libdrm2 libexpat1 libgbm1 \
    libglib2.0-0 libnspr4 libnss3 libudev1 libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6 \
    libxfixes3 libxkbcommon0 libxrandr2 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=lyrics /opt/lyrics /opt/lyrics
ENV LYRIC_RENDER_DIR=/opt/lyrics

RUN groupadd -g 1001 nodejs \
  && useradd -u 1001 -g nodejs -M -s /usr/sbin/nologin nextjs

# server.js plus its traced node_modules.
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
# Static assets are deliberately not traced, so they are copied explicitly.
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/scripts/lyric_timing.py ./scripts/lyric_timing.py
COPY --from=builder --chown=nextjs:nodejs /app/scripts/vocal_separate.py ./scripts/vocal_separate.py

USER nextjs

# Draw one real lyric as the user the site runs as. If this image can't, the
# build stops here and the version already live keeps running.
RUN node /opt/lyrics/selfcheck.mjs

EXPOSE 3000

# Run the standalone server directly. Using "next start" here logs
# '"next start" does not work with "output: standalone"' and ignores the
# standalone bundle entirely.
CMD ["node", "server.js"]
