'use client';

// Character Studio: design, check and lock professional reusable characters.
//
// Three ways to make a character, all ending in the same locked asset:
//   1. Built-in (free): presets and every look control, drawn by the rig.
//   2. Made by AI: the AI Director designs the look, voice and acting from a
//      description (paid, price shown first, off unless switched on).
//   3. Uploaded: the creator's own art is pinned as reference images by hash
//      (kept on this device), next to the rig that animates the character.
//
// The live preview and every sheet in the package are drawn by the same code
// as the final animation, so what is approved here is what appears on screen.

import { useEffect, useMemo, useState } from 'react';
import {
  ACCENTS,
  ACCESSORIES,
  BOTTOM_STYLES,
  BROW_WEIGHTS,
  characterSvg,
  createCharacterAsset,
  DELIVERIES,
  EXPRESSIONS,
  EYE_SHAPES,
  FACE_SHAPES,
  FACIAL_HAIR,
  generateRig,
  HAIR_COLORS,
  HAIR_STYLES,
  NOSE_STYLES,
  normalizeRig,
  POSES,
  POSTURES,
  SHOE_STYLES,
  SKIN_TONES,
  TOP_STYLES,
  VIEWS,
  VISEMES,
  WALK_STYLES,
} from '@/lib/maestro/characters';
import { characterPackage } from '@/lib/maestro/character-package';
import { normalizeMaestroCharacter } from '@/lib/maestro/director-concept';
import { lookOptions, nameAllowed } from '@/lib/maestro/uniqueness';
import { getDirectorPricing, maestroLooks, requestMaestroCharacter } from '@/lib/cinexvideo-client';
import { ELEVEN_VOICES, elevenVoiceFor, elevenVoiceLabel, KOKORO_VOICE_IDS, kokoroSpeed, kokoroVoiceFor, voiceLabel } from '@/lib/maestro/voices';

const directorEnabled = process.env.NEXT_PUBLIC_CINEX_MAESTRO_DIRECTOR === 'on';
// The cross-creator registry is on only after its migration is applied.
const registryEnabled = process.env.NEXT_PUBLIC_CINEX_MAESTRO_LOOKS === 'on';
const FINAL_VOICES_ON = process.env.NEXT_PUBLIC_CINEX_MAESTRO_VOICES === 'on';

const PRESETS = [
  { label: 'Courier', rig: { hair: { style: 'ponytail' }, outfit: { top: { style: 'jacket', color: '#44bba4', accent: '#f2f4f3' }, bottom: { style: 'jeans', color: '#29335c' }, shoes: { style: 'sneakers' } }, accessory: 'bag', acting: { energy: 0.8, walk: 'brisk' } } },
  { label: 'Detective', rig: { hair: { style: 'short', color: '#3b2416' }, face: { shape: 'square', brows: 'thick', facialHair: 'stubble' }, outfit: { top: { style: 'coat', color: '#a8875a', accent: '#e9d8a6' }, bottom: { style: 'pants', color: '#3a3530' }, shoes: { style: 'formal', color: '#2b2118' } }, acting: { energy: 0.35, posture: 'proud', signature: 'think' } } },
  { label: 'Chef', rig: { hair: { style: 'buzz' }, outfit: { top: { style: 'coat', color: '#f2f4f3', accent: '#1d1a2b' }, bottom: { style: 'pants', color: '#22223b' }, shoes: { style: 'formal' } }, acting: { energy: 0.7, signature: 'point' } } },
  { label: 'Grandparent', rig: { hair: { style: 'bun', color: '#c9c3bd' }, build: { height: 0.92 }, outfit: { top: { style: 'sweater', color: '#a1c181', accent: '#e9d8a6' }, bottom: { style: 'skirt', color: '#7b4b94' }, shoes: { style: 'formal', color: '#6a3e1f' } }, accessory: 'glasses', acting: { energy: 0.3, walk: 'shuffle' } } },
  { label: 'Musician', rig: { hair: { style: 'locs', color: '#1b1412' }, outfit: { top: { style: 'tank', color: '#22223b', accent: '#f3a712' }, bottom: { style: 'jeans', color: '#3f88c5' }, shoes: { style: 'boots' } }, accessory: 'headphones', acting: { energy: 0.9, walk: 'swagger', signature: 'cheer' } } },
  { label: 'Scientist', rig: { hair: { style: 'curly', color: '#6a3e1f' }, face: { freckles: true }, outfit: { top: { style: 'coat', color: '#f2f4f3', accent: '#3f88c5' }, bottom: { style: 'pants', color: '#29335c' } }, accessory: 'glasses', acting: { energy: 0.6, signature: 'think' } } },
];

const SHEETS = [
  ['turnaround', 'Turnaround'],
  ['expressions', 'Expressions'],
  ['mouth_shapes', 'Mouth shapes'],
  ['hands', 'Hands'],
  ['poses', 'Poses'],
  ['wardrobe', 'Wardrobe'],
  ['model', 'Model sheet'],
];

const BCP47 = { us: 'en-US', uk: 'en-GB', scottish: 'en-GB', caribbean: 'en-JM', received: 'en-GB', northern: 'en-GB' };

function setPath(obj, path, value) {
  const out = structuredClone(obj);
  const keys = path.split('.');
  let o = out;
  for (const k of keys.slice(0, -1)) {
    o[k] = o[k] && typeof o[k] === 'object' ? o[k] : {};
    o = o[k];
  }
  o[keys[keys.length - 1]] = value;
  return out;
}
const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
const deepMerge = (a, b) => {
  const out = structuredClone(a);
  for (const [k, v] of Object.entries(b || {})) out[k] = v && typeof v === 'object' && !Array.isArray(v) ? deepMerge(out[k] || {}, v) : v;
  return out;
};

// ---------------------------------------------------------------- uploads on this device

const DB = 'cinex-maestro-refs';
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('images');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function putImage(hash, blob) {
  const db = await idb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction('images', 'readwrite');
    tx.objectStore('images').put(blob, hash);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
async function getImage(hash) {
  const db = await idb();
  return new Promise((resolve) => {
    const req = db.transaction('images').objectStore('images').get(hash);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => resolve(null);
  });
}
async function sha256(blob) {
  const buf = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function LocalImage({ url, alt }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let revoke = null;
    let live = true;
    const hash = String(url).startsWith('local:') ? url.slice(6) : null;
    if (!hash) {
      setSrc(url);
      return undefined;
    }
    getImage(hash).then((blob) => {
      if (!live || !blob) return;
      revoke = URL.createObjectURL(blob);
      setSrc(revoke);
    });
    return () => {
      live = false;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [url]);
  if (!src) return <span className="maestro-muted">Image not on this device.</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} className="cs-ref-img" />;
}

// ---------------------------------------------------------------- controls

function Select({ rig, path, label, options, onChange }) {
  return (
    <label>
      {label}
      <select value={getPath(rig, path)} onChange={(e) => onChange(path, e.target.value)}>
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
    </label>
  );
}
function Colour({ rig, path, label, swatches, onChange }) {
  const value = getPath(rig, path);
  return (
    <label>
      {label}
      <span className="cs-colour">
        <input type="color" value={value} onChange={(e) => onChange(path, e.target.value)} aria-label={label} />
        {swatches?.map((c) => (
          <button key={c} type="button" className={`cs-swatch${c === value ? ' is-on' : ''}`} style={{ background: c }} onClick={() => onChange(path, c)} aria-label={`${label} ${c}`} />
        ))}
      </span>
    </label>
  );
}
function Range({ rig, path, label, min, max, step = 0.01, onChange }) {
  return (
    <label>
      {label} <span className="maestro-muted">{Number(getPath(rig, path)).toFixed(step < 1 ? 2 : 0)}</span>
      <input type="range" min={min} max={max} step={step} value={getPath(rig, path)} onChange={(e) => onChange(path, Number(e.target.value))} />
    </label>
  );
}
function Check({ rig, path, label, onChange }) {
  return (
    <label className="maestro-inline">
      <input type="checkbox" checked={Boolean(getPath(rig, path))} onChange={(e) => onChange(path, e.target.checked)} /> {label}
    </label>
  );
}

// ---------------------------------------------------------------- the studio

export default function CharacterStudio({ input, setInput, plan, makePlan }) {
  const [index, setIndex] = useState(0);
  const [view, setView] = useState('three');
  const [expression, setExpression] = useState('neutral');
  const [pose, setPose] = useState('idle');
  const [viseme, setViseme] = useState('rest');
  const [sheet, setSheet] = useState('turnaround');
  const [notice, setNotice] = useState('');
  const [options, setOptions] = useState([]);
  const [rightsOk, setRightsOk] = useState(false);
  const [optionRound, setOptionRound] = useState(0);
  const castList = input.cast.filter((c) => c.name?.trim());
  const entry = castList[index] || castList[0];
  const planned = plan?.cast?.find((c) => c.name === entry?.name);

  // The rig being edited: the creator's own edits, else the planned look.
  const rig = useMemo(() => {
    if (!entry) return null;
    const base = planned?.rig || generateRig({ name: entry.name, role: entry.role || 'character', seed: input.seed });
    return normalizeRig(entry.rig ? { ...base, ...entry.rig, name: entry.name, role: entry.role || base.role } : base);
  }, [entry, planned, input.seed]);
  const [hearing, setHearing] = useState('');
  const asset = useMemo(() => (rig ? createCharacterAsset({ rig }) : null), [rig]);
  const pkg = useMemo(() => (rig && asset ? characterPackage(asset) : null), [rig, asset]);

  if (!entry || !rig) return <p className="maestro-muted">Add a cast member on the Showrunner tab first.</p>;

  const writeRig = (next) => {
    const realIndex = input.cast.findIndex((c) => c === entry);
    setInput((s) => ({ ...s, cast: s.cast.map((c, i) => (i === realIndex ? { ...c, rig: normalizeRig(next), source: c.source || 'studio' } : c)) }));
  };
  const change = (path, value) => writeRig(setPath(rig, path, value));
  const applyPreset = (p) => writeRig(deepMerge(rig, p.rig));
  const surprise = () => writeRig({ ...generateRig({ name: rig.name, role: rig.role, seed: `${Date.now()}` }), goal: rig.goal, flaw: rig.flaw, personality: rig.personality, references: rig.references, wardrobe: rig.wardrobe });
  const saveLook = () => {
    const name = `Look ${rig.wardrobe.length + 2}`;
    writeRig({ ...rig, wardrobe: [...rig.wardrobe, { id: `look-${Date.now().toString(36)}`, name, outfit: rig.outfit, accessory: rig.accessory }] });
    setNotice(`Saved this outfit to the wardrobe as "${name}".`);
  };
  const useInShow = async () => {
    const named = nameAllowed(rig.name);
    if (!named.ok) return setNotice(named.reason);
    if (registryEnabled) {
      try {
        await maestroLooks('claim', { rig, asset_id: asset.asset_id });
      } catch (e) {
        if (e.status === 409 || e.status === 422) return setNotice(e.message);
        if (e.status !== 401) return setNotice(`The uniqueness check could not run: ${e.message}`);
        return setNotice('Sign in so we can make sure no other creator has this look.');
      }
    }
    makePlan(input);
    return setNotice(registryEnabled ? 'This look is yours: no other creator has one like it. Your show uses it in every shot and the Production Bible has locked it.' : 'Your show now uses this look in every shot. The Production Bible has locked it.');
  };
  const getOptions = async () => {
    const round = optionRound + 1;
    setOptionRound(round);
    const named = nameAllowed(rig.name);
    if (!named.ok) return setNotice(named.reason);
    if (registryEnabled) {
      try {
        const res = await maestroLooks('options', { name: rig.name, role: rig.role, seed: `${rig.name}:${round}`, count: 4 });
        return setOptions(res.options || []);
      } catch (e) {
        if (e.status !== 401) return setNotice(e.message);
      }
    }
    return setOptions(lookOptions({ name: rig.name, role: rig.role, seed: `${rig.name}:${round}:${Date.now()}`, count: 4, base: rig }));
  };
  const chooseOption = (o) => {
    writeRig({ ...o, goal: rig.goal, flaw: rig.flaw, personality: rig.personality, references: rig.references, wardrobe: rig.wardrobe, voice: rig.voice, acting: rig.acting });
    setOptions([]);
  };
  const hearVoice = async () => {
    // The free natural voice this character really speaks with.
    setHearing('Getting the voice ready…');
    try {
      const { loadNaturalVoices, speakNatural } = await import('@/lib/maestro/zero/natural-voice-browser');
      const tts = await loadNaturalVoices(({ loaded, total }) => total && setHearing(`Downloading the free voices (one time only)… ${Math.round((loaded / total) * 100)}%`));
      setHearing('Speaking…');
      const { samples, sampleRate } = await speakNatural(tts, `Hi, I'm ${rig.name.split(' ')[0]}. ${rig.goal || 'Let\'s make a show.'}`, { voice: kokoroVoiceFor(rig.voice, rig.name), speed: kokoroSpeed(rig.voice) });
      const ctx = new AudioContext();
      const buf = ctx.createBuffer(1, samples.length, sampleRate);
      buf.copyToChannel(Float32Array.from(samples), 0);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.onended = () => ctx.close();
      src.start();
      setHearing('');
    } catch {
      setHearing('');
      if (typeof window === 'undefined' || !window.speechSynthesis) return setNotice('This device could not play the voice.');
      const u = new SpeechSynthesisUtterance(`Hi, I'm ${rig.name.split(' ')[0]}.`);
      u.lang = BCP47[rig.voice.accent] || 'en-US';
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    }
    return undefined;
  };
  const hearFinalVoice = async () => {
    // The final voice, recorded once by the voice service (paid, about 1 credit).
    setHearing('Recording a sample…');
    try {
      const { maestroVoices } = await import('@/lib/cinexvideo-client');
      const { newRequestKey, playVoiceAudio } = await import('@/lib/maestro/zero/final-voice-browser');
      const res = await maestroVoices('audition', {
        voice_id: elevenVoiceFor(rig.voice, rig.name, rig.role),
        text: `Hi, I'm ${rig.name.split(' ')[0]}. ${rig.goal || 'Let\'s make a show.'}`,
        idempotency_key: newRequestKey(),
      });
      const take = res.scenes?.[0];
      if (!take?.audio) throw new Error('The voice service did not answer. You were not charged.');
      await playVoiceAudio(take.audio, take.mime);
      setNotice(res.credits_charged != null ? `Sample cost ${res.credits_charged} credit${res.credits_charged === 1 ? '' : 's'}.` : '');
    } catch (e) {
      setNotice(e.status === 401 ? 'Sign in to hear final voices.' : e.message || 'The sample could not play.');
    }
    setHearing('');
    return undefined;
  };
  const upload = async (files, kind) => {
    if (!rightsOk) return setNotice('Please confirm you made this art or own the rights to it first.');
    const refs = [...rig.references];
    for (const f of files) {
      if (!/^image\/(png|jpe?g|webp)$/.test(f.type) || f.size > 15 * 1024 * 1024) {
        setNotice('Use PNG, JPG or WebP images up to 15 MB.');
        continue;
      }
      const hash = await sha256(f);
      await putImage(hash, f);
      if (!refs.some((r) => r.sha256 === hash)) refs.push({ kind, source: 'upload', url: `local:${hash}`, sha256: hash, view: 'front' });
    }
    writeRig({ ...rig, references: refs.slice(0, 8) });
    return undefined;
  };
  const downloadPackage = () => {
    const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${rig.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-character-package.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const previewSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-180 -480 360 510">${characterSvg(rig, {
    view,
    pose,
    expression,
    mouth: { shape: viseme, open: viseme === 'rest' || viseme === 'M' ? 0 : 0.8 },
    gesture: 0.2,
    walkPhase: 0.2,
    breathe: 0.25,
    uid: 'csp',
  })}</svg>`;

  return (
    <section className="maestro-panel cs">
      <div className="maestro-row">
        {castList.map((c, i) => (
          <button key={c.name} type="button" className={i === index ? 'maestro-primary' : ''} onClick={() => setIndex(i)}>
            {c.name}
          </button>
        ))}
      </div>

      <div className="cs-grid">
        <div className="cs-preview">
          {/* SVG comes from our own renderer; user text in it is XML-escaped. */}
          <div className="cs-stage" dangerouslySetInnerHTML={{ __html: previewSvg }} />
          <div className="cs-chips" role="group" aria-label="View">
            {VIEWS.map((v) => (
              <button key={v} type="button" className={v === view ? 'is-on' : ''} onClick={() => setView(v)}>{v === 'three' ? '¾' : v}</button>
            ))}
          </div>
          <label>Expression<select value={expression} onChange={(e) => setExpression(e.target.value)}>{EXPRESSIONS.map((e) => <option key={e}>{e}</option>)}</select></label>
          <label>Pose<select value={pose} onChange={(e) => setPose(e.target.value)}>{POSES.map((p) => <option key={p}>{p}</option>)}</select></label>
          <label>Mouth shape<select value={viseme} onChange={(e) => setViseme(e.target.value)}>{VISEMES.map((v) => <option key={v}>{v}</option>)}</select></label>
          <p className="maestro-muted">Look {asset.hash} · asset {asset.asset_id}</p>
          <div className="maestro-row">
            <button type="button" className="maestro-primary" onClick={useInShow}>Use this look in my show</button>
            <button type="button" onClick={downloadPackage}>Download character package</button>
          </div>
          {notice && <p className="maestro-banner">{notice}</p>}
        </div>

        <div className="cs-controls">
          <details open>
            <summary>Start from</summary>
            <div className="maestro-row">
              {PRESETS.map((p) => (
                <button key={p.label} type="button" onClick={() => applyPreset(p)}>{p.label}</button>
              ))}
              <button type="button" onClick={surprise}>Surprise me</button>
              <button type="button" className="maestro-primary" onClick={getOptions}>Give me options</button>
            </div>
            {options.length > 0 && (
              <div className="cs-options">
                {options.map((o, i) => (
                  <button key={i} type="button" className="cs-option" onClick={() => chooseOption(o)} aria-label={`Option ${i + 1}`}>
                    <span dangerouslySetInnerHTML={{ __html: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-110 -430 220 450">${characterSvg(o, { view: 'three', breathe: 0.25, uid: `op${i}` })}</svg>` }} />
                    <span>Option {i + 1}</span>
                  </button>
                ))}
              </div>
            )}
            {!registryEnabled && <p className="maestro-muted">Options are new looks made for you. The check that no other creator has the same look switches on with sign-in.</p>}
            <AiCharacter rig={rig} onRig={(r) => writeRig({ ...r, references: rig.references, wardrobe: rig.wardrobe })} setNotice={setNotice} />
          </details>
          <details open>
            <summary>Story</summary>
            <label>Role<input value={rig.role} maxLength={80} onChange={(e) => { change('role', e.target.value); }} /></label>
            <label>Goal<input value={rig.goal} maxLength={200} onChange={(e) => change('goal', e.target.value)} /></label>
            <label>Flaw<input value={rig.flaw} maxLength={200} onChange={(e) => change('flaw', e.target.value)} /></label>
            <label>Personality<input value={rig.personality} maxLength={200} onChange={(e) => change('personality', e.target.value)} /></label>
          </details>
          <details>
            <summary>Body</summary>
            <Range rig={rig} path="build.height" label="Height" min={0.7} max={1.25} onChange={change} />
            <Range rig={rig} path="build.width" label="Build" min={0.75} max={1.4} onChange={change} />
            <Range rig={rig} path="build.shoulders" label="Shoulders" min={0.8} max={1.3} onChange={change} />
            <Range rig={rig} path="build.waist" label="Waist" min={0.8} max={1.3} onChange={change} />
            <Range rig={rig} path="build.hips" label="Hips" min={0.8} max={1.3} onChange={change} />
            <Range rig={rig} path="build.headScale" label="Head size" min={0.85} max={1.25} onChange={change} />
            <Colour rig={rig} path="skin" label="Skin" swatches={SKIN_TONES} onChange={change} />
          </details>
          <details>
            <summary>Face</summary>
            <div className="maestro-row">
              <Select rig={rig} path="face.shape" label="Face shape" options={FACE_SHAPES} onChange={change} />
              <Select rig={rig} path="face.eyes" label="Eyes" options={EYE_SHAPES} onChange={change} />
              <Select rig={rig} path="face.nose" label="Nose" options={NOSE_STYLES} onChange={change} />
              <Select rig={rig} path="face.brows" label="Brows" options={BROW_WEIGHTS} onChange={change} />
              <Select rig={rig} path="face.facialHair" label="Facial hair" options={FACIAL_HAIR} onChange={change} />
            </div>
            <Colour rig={rig} path="eyes.color" label="Eye colour" swatches={['#3b2416', '#1b1412', '#2c5f2d', '#2e5e8a', '#6a3e1f', '#6d6f7a']} onChange={change} />
            <div className="maestro-row">
              <Check rig={rig} path="face.lashes" label="Lashes" onChange={change} />
              <Check rig={rig} path="face.freckles" label="Freckles" onChange={change} />
            </div>
          </details>
          <details>
            <summary>Hair</summary>
            <Select rig={rig} path="hair.style" label="Style" options={HAIR_STYLES} onChange={change} />
            <Colour rig={rig} path="hair.color" label="Colour" swatches={HAIR_COLORS} onChange={change} />
          </details>
          <details>
            <summary>Outfit</summary>
            <div className="maestro-row">
              <Select rig={rig} path="outfit.top.style" label="Top" options={TOP_STYLES} onChange={change} />
              <Select rig={rig} path="outfit.bottom.style" label="Bottoms" options={BOTTOM_STYLES} onChange={change} />
              <Select rig={rig} path="outfit.shoes.style" label="Shoes" options={SHOE_STYLES} onChange={change} />
              <Select rig={rig} path="accessory" label="Accessory" options={ACCESSORIES} onChange={change} />
            </div>
            <Colour rig={rig} path="outfit.top.color" label="Top colour" onChange={change} />
            <Colour rig={rig} path="outfit.top.accent" label="Accent colour" onChange={change} />
            <Colour rig={rig} path="outfit.bottom.color" label="Bottoms colour" onChange={change} />
            <Colour rig={rig} path="outfit.shoes.color" label="Shoes colour" onChange={change} />
          </details>
          <details>
            <summary>Wardrobe library ({rig.wardrobe.length + 1} looks)</summary>
            <p className="maestro-muted">Approved outfit variants. Each one keeps the same face, body and voice.</p>
            <button type="button" onClick={saveLook}>Save current outfit as a look</button>
            <ul>
              {rig.wardrobe.map((w) => (
                <li key={w.id} className="maestro-row">
                  <input aria-label="Look name" value={w.name} maxLength={40} onChange={(e) => writeRig({ ...rig, wardrobe: rig.wardrobe.map((x) => (x.id === w.id ? { ...x, name: e.target.value } : x)) })} />
                  <button type="button" onClick={() => writeRig({ ...rig, outfit: w.outfit, accessory: w.accessory })}>Wear</button>
                  <button type="button" onClick={() => writeRig({ ...rig, wardrobe: rig.wardrobe.filter((x) => x.id !== w.id) })}>Remove</button>
                </li>
              ))}
            </ul>
          </details>
          <details>
            <summary>Voice profile</summary>
            <div className="maestro-row">
              <Select rig={rig} path="voice.accent" label="Accent" options={Object.keys(ACCENTS)} onChange={change} />
              <Select rig={rig} path="voice.delivery" label="Delivery" options={DELIVERIES} onChange={change} />
            </div>
            <Range rig={rig} path="voice.rate" label="Speed (words per minute)" min={110} max={230} step={1} onChange={change} />
            <h4>Final voice</h4>
            <p className="maestro-muted">The voice {rig.name.split(' ')[0] || 'this character'} speaks with in your finished episodes: a studio-quality acted voice.</p>
            <label>
              Final voice
              <select value={elevenVoiceFor(rig.voice, rig.name, rig.role)} onChange={(e) => change('voice.eleven', e.target.value)}>
                {ELEVEN_VOICES.map((v) => <option key={v.id} value={v.id}>{elevenVoiceLabel(v.id)}</option>)}
              </select>
            </label>
            {FINAL_VOICES_ON
              ? <button type="button" onClick={hearFinalVoice} disabled={Boolean(hearing)}>{hearing || 'Hear the final voice (1 credit)'}</button>
              : <p className="maestro-muted">Final voice samples open soon.</p>}
            <h4>Draft voice (free)</h4>
            <p className="maestro-muted">A free stand-in used only in storyboard previews, so you can check timing before paying. It is replaced by the final voice above in your finished episode.</p>
            <label>
              Draft voice
              <select value={kokoroVoiceFor(rig.voice, rig.name)} onChange={(e) => change('voice.natural', e.target.value)}>
                {KOKORO_VOICE_IDS.map((id) => <option key={id} value={id}>{voiceLabel(id)}</option>)}
              </select>
            </label>
            <button type="button" onClick={hearVoice} disabled={Boolean(hearing)}>{hearing || 'Hear the draft voice (free)'}</button>
          </details>
          <details>
            <summary>Acting profile</summary>
            <Range rig={rig} path="acting.energy" label="Energy" min={0} max={1} onChange={change} />
            <div className="maestro-row">
              <Select rig={rig} path="acting.walk" label="Walk" options={WALK_STYLES} onChange={change} />
              <Select rig={rig} path="acting.posture" label="Posture" options={POSTURES} onChange={change} />
              <Select rig={rig} path="acting.signature" label="Signature gesture" options={POSES} onChange={change} />
            </div>
            <label>Mannerism<input value={rig.acting.mannerism} maxLength={120} placeholder="e.g. taps the table when nervous" onChange={(e) => change('acting.mannerism', e.target.value)} /></label>
          </details>
          <details>
            <summary>Reference images ({rig.references.length})</summary>
            <p className="maestro-muted">Upload your own turnaround, expression sheet or portrait. Each image is pinned by its fingerprint and stays on this device. Generative video will use them to keep the character&apos;s identity.</p>
            <label className="maestro-inline">
              <input type="checkbox" checked={rightsOk} onChange={(e) => setRightsOk(e.target.checked)} /> I made this art or own the rights to use it. It is not a copy of an existing character.
            </label>
            <div className="maestro-row">
              {['turnaround', 'expressions', 'portrait', 'outfit'].map((k) => (
                <label key={k} className="cs-upload">
                  Upload {k}
                  <input type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={!rightsOk} onChange={(e) => upload([...e.target.files], k)} />
                </label>
              ))}
            </div>
            <div className="cs-refs">
              {rig.references.map((r) => (
                <figure key={r.sha256 || r.url}>
                  <LocalImage url={r.url} alt={`${rig.name} ${r.kind}`} />
                  <figcaption className="maestro-muted">{r.kind} · {r.source} · {r.sha256.slice(0, 10)}</figcaption>
                  <button type="button" onClick={() => writeRig({ ...rig, references: rig.references.filter((x) => x !== r) })}>Remove</button>
                </figure>
              ))}
            </div>
          </details>
        </div>
      </div>

      <h3>Character package</h3>
      <div className="maestro-row" role="tablist">
        {SHEETS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={sheet === id} className={sheet === id ? 'maestro-primary' : ''} onClick={() => setSheet(id)}>{label}</button>
        ))}
      </div>
      <div className="maestro-svg cs-sheet" dangerouslySetInnerHTML={{ __html: pkg.sheets[sheet] }} />
      <div className="cs-profiles">
        <div>
          <h4>Voice profile</h4>
          <p className="maestro-muted">{pkg.voice_profile.voice} · {pkg.voice_profile.accent} accent · {pkg.voice_profile.delivery} delivery · pitch {pkg.voice_profile.pitch} · {pkg.voice_profile.rate_wpm} wpm</p>
        </div>
        <div>
          <h4>Acting profile</h4>
          <p className="maestro-muted">{pkg.acting_profile.energy_label} energy · {pkg.acting_profile.walk} walk · {pkg.acting_profile.posture} posture · signature: {pkg.acting_profile.signature_gesture}{pkg.acting_profile.mannerism ? ` · ${pkg.acting_profile.mannerism}` : ''}</p>
        </div>
      </div>
    </section>
  );
}

function AiCharacter({ rig, onRig, setNotice }) {
  const [text, setText] = useState('');
  const [state, setState] = useState({ step: 'idle' });
  if (!directorEnabled) return <p className="maestro-muted">Designing a character with the AI Director will appear here once it is switched on for your account.</p>;
  const quote = async () => {
    if (!text.trim()) return setNotice('Describe the character first.');
    setState({ step: 'pricing' });
    try {
      const prices = await getDirectorPricing();
      if (!prices?.maestro_character) return setState({ step: 'error', message: 'The AI Director is not available right now.' });
      return setState({ step: 'confirm', price: prices.maestro_character });
    } catch (e) {
      return setState({ step: 'error', message: e.status === 401 ? 'Sign in to use the AI Director.' : e.message });
    }
  };
  const run = async () => {
    setState((s) => ({ ...s, step: 'working' }));
    try {
      const raw = await requestMaestroCharacter(`Name: ${rig.name}\nRole: ${rig.role}\nDescription: ${text}`);
      const c = normalizeMaestroCharacter({ character: raw });
      if (!c) return setState({ step: 'error', message: 'The AI Director answer could not be used. Nothing changed.' });
      onRig({ ...c.rig, name: rig.name });
      setNotice('The AI Director designed this look. Change anything you like, then use it in your show.');
      return setState({ step: 'idle' });
    } catch (e) {
      return setState({ step: 'error', message: e.message });
    }
  };
  return (
    <div className="cs-ai">
      <label>
        Or describe them and let the AI Director design the look
        <textarea rows={2} maxLength={1200} value={text} placeholder="A tired night-shift nurse in her fifties, warm but blunt, always in teal scrubs and red sneakers" onChange={(e) => setText(e.target.value)} />
      </label>
      {state.step === 'confirm' ? (
        <div className="maestro-row">
          <button type="button" className="maestro-primary" onClick={run}>Design it (up to {state.price.max_credits} credits, usually {state.price.typical_credits})</button>
          <button type="button" onClick={() => setState({ step: 'idle' })}>Cancel</button>
        </div>
      ) : (
        <button type="button" disabled={state.step === 'pricing' || state.step === 'working'} onClick={quote}>
          {state.step === 'working' ? 'The AI Director is designing…' : 'Design with the AI Director (paid, price shown first)'}
        </button>
      )}
      {state.step === 'error' && <p className="maestro-muted">{state.message}</p>}
    </div>
  );
}
