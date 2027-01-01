// Run while the image is built: draws half a second of lyrics with exactly
// what the site uses, and fails the build if the words don't come out.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const here = import.meta.dirname;
const dir = mkdtempSync(path.join(tmpdir(), 'lyrics-check-'));
try {
  const project = path.join(dir, 'p');
  mkdirSync(path.join(project, 'assets'), { recursive: true });
  const fonts = path.join(here, 'node_modules/@fontsource');
  for (const f of ['montserrat/files/montserrat-latin-800-normal', 'montserrat/files/montserrat-latin-ext-800-normal', 'anton/files/anton-latin-400-normal', 'anton/files/anton-latin-ext-400-normal', 'cormorant-garamond/files/cormorant-garamond-latin-600-italic', 'cormorant-garamond/files/cormorant-garamond-latin-ext-600-italic']) statSync(path.join(fonts, `${f}.woff2`));
  copyFileSync(path.join(fonts, 'anton/files/anton-latin-400-normal.woff2'), path.join(project, 'assets/latin.woff2'));
  const draw = (name, cues) => {
    writeFileSync(path.join(project, 'index.html'), readFileSync(path.join(here, 'template.html'), 'utf8')
      .replace('/*FONTS*/', '@font-face{font-family:"CX Lyrics";src:url("assets/latin.woff2") format("woff2")}')
      .replaceAll('__WIDTH__', '1920').replaceAll('__HEIGHT__', '368').replaceAll('__SECONDS__', '0.5')
      .replace('__DATA__', () => JSON.stringify({ style: 'impact', unit: 1080, height: 368, cues })));
    const out = path.join(dir, name);
    const browser = path.join(here, 'chrome-headless-shell');
    execFileSync(process.execPath, [path.join(here, 'node_modules/hyperframes/bin/hyperframes.mjs'), 'render', project, '-o', out, '--format', 'png-sequence', '--fps', '30', '--workers', '1', '--sdr', '--refuse-outside-files', '--no-best-effort'], {
      stdio: 'inherit',
      timeout: 120_000,
      env: { PATH: process.env.PATH, NODE_ENV: 'production', HOME: dir, TMPDIR: dir, HYPERFRAMES_BROWSER_PATH: browser, PRODUCER_HEADLESS_SHELL_PATH: browser, PRODUCER_RESTRICT_PAGE_NETWORK: 'true', HYPERFRAMES_RENDER_LOCK: 'off', HYPERFRAMES_NO_TELEMETRY: '1', DO_NOT_TRACK: '1', HYPERFRAMES_NO_UPDATE_CHECK: '1', HYPERFRAMES_SKIP_SKILLS: '1', HYPERFRAMES_NO_OPTIONAL_INSTALL: '1' },
    });
    const frames = readdirSync(out).filter((f) => f.endsWith('.png'));
    if (frames.length !== 15) throw new Error(`expected 15 frames, got ${frames.length}`);
    return statSync(path.join(out, frames[10])).size;
  };
  const blank = draw('blank', []);
  const words = draw('words', [{ start: 0, end: 500, words: [{ text: 'LYRICS', start: 0, end: 400 }] }]);
  if (!(words > blank + 4000)) throw new Error(`no words were drawn (${blank} and ${words} bytes)`);
  console.log('lyrics self-check passed');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
