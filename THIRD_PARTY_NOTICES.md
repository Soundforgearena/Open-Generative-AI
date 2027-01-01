# Third-party notices

CineXVideo uses these projects. The AI Director uses adapted material from the
first two; the others draw animated lyrics on music videos.

## Visual Skills

- Author: Serge Shima (https://sergeshima.com, https://aimasters.me, https://t.me/aimastersme)
- Source: https://github.com/smixs/visual-skills
- Copyright (c) 2026 Serge Shima
- License: Creative Commons Attribution 4.0 International (https://creativecommons.org/licenses/by/4.0/)
- Used in: `lib/director/film-craft.js`, `lib/generation/video-tiers.js`
- Changes: selected directing rules were condensed, rewritten and changed for
  single-shot scenes, continuous episodes and CineXVideo's own camera, dance
  and sound rules. The author does not endorse CineXVideo.

## Animation Principles

- Author: Dylan Tarre
- Source: https://github.com/dylantarre/animation-principles
- Used in: `lib/director/film-craft.js`, `lib/maestro/acting.js`, `lib/generation/render-style.js`
- Changes: rewritten as direction for AI video models.

MIT License

Copyright (c) 2025-2026 Dylan Tarre

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## HyperFrames

- Author: HeyGen
- Source: https://github.com/heygen-com/hyperframes
- License: Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0)
- Used in: `lib/exports/lyric-overlay.js`, installed unchanged in the server
  image from `render/lyrics/package.json`. The lyric designs
  (`render/lyrics/template.html`) are CineXVideo's own. GSAP is not used.

## Lyric typefaces

Cormorant Garamond, Montserrat and Anton, from Fontsource, under the SIL Open
Font License 1.1 (https://openfontlicense.org). Each package in the server
image carries its copyright notice and licence.
