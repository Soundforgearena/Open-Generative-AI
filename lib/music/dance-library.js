// Real-world dance vocabulary, by style (music videos only).
//
// The choreography step used to invent moves from a genre name, and the
// video model then performed whatever it imagined: grinning party dancing,
// overhead claps, a medley of steps. Owner, 2026-12-20: "research real-world
// dances for all genres, including freestyle, pop and lock". So every dance
// shot now picks from this library: named moves that dancers of each scene
// actually do, each written as plain body mechanics a video model can
// perform, plus how the style feels and what never belongs in it.
//
// Sources: style histories and move names from Wikipedia (Hip hop dance,
// Popping, Locking, Electric boogaloo), the Campbellock site (locking moves,
// in the words of the style's family), Red Bull Dance and STEEZY glossaries
// (popping/locking guides, hip hop party dances), Jamaica Observer (dancehall
// moves), Rolling Stone Africa (African dance moves that travelled the world).
// Moves that video models reliably wreck (power moves, flips, splits, dips to
// the floor) are left out on purpose, and so are moves that are sexual or tied
// to gang signs.

export const LIBRARY_VERSION = 'dance-library-2026-12-20';

/** One move: its real name and what the body does. */
const m = (name, body) => Object.freeze({ name, body });

export const DANCE_STYLES = Object.freeze([
  {
    key: 'hiphop_freestyle',
    name: 'Hip hop freestyle',
    origin: 'New York and LA street and club scenes, 1980s to now',
    music: 'boom bap, hip hop, R&B, rap at 85-100 BPM',
    bpm: [80, 105],
    feel: 'improvised grooves that ride the beat: knees soft, chest and shoulders loose, texture changes on the snare, a clean freeze on the accent',
    moves: [
      m('Bounce', 'knees flex down on every beat, chest and head ride the bounce, arms loose at the sides'),
      m('Rock', 'upper body rocks forward and back from the hips on the beat, shoulders relaxed'),
      m('Two-step', 'step side to side, the trailing foot taps in on each count, shoulders swing with it'),
      m('Bankhead Bounce', 'Atlanta groove: bounce on the beat while the shoulders and elbows pump up and down alternately'),
      m('Biz Markie', 'arms swing across the body side to side while the hips rock with them, cool and relaxed'),
      m('Freeze on the accent', 'everything stops sharply on the big hit, holds for a beat, then melts back into the groove'),
    ],
    never: ['robotic arm waving', 'random unrelated moves stitched together'],
  },
  {
    key: 'popping',
    name: 'Popping',
    origin: 'Fresno and Oakland, California, 1970s (Electric Boogaloos, boogaloo)',
    music: 'funk, electro, G-funk, hip hop at 90-110 BPM',
    bpm: [88, 112],
    feel: 'every hit lands exactly on the snare; the body is otherwise smooth and controlled, a cool, focused face',
    moves: [
      m('Hits (pops)', 'quick contract-and-release of the chest, arms and legs so the body jerks sharply on each beat, then relaxes'),
      m('Fresno', 'side-to-side step with alternating arm and leg hits: step out, arm comes up and hits, step back, other side'),
      m('Boogaloo rolls', 'loose circular rolls through the hips, knees and torso, like a body without bones'),
      m('Waving', 'a smooth wave travels from one fingertip through the arms and shoulders to the other hand'),
      m('Tutting', 'arms and hands snap into crisp right-angle shapes, one geometric pose per beat'),
      m('Dime stop', 'a smooth glide or wave that stops dead in one instant, frozen, then moves on'),
    ],
    never: ['floppy uncontrolled shaking', 'grinning at the camera'],
  },
  {
    key: 'locking',
    name: 'Locking',
    origin: 'Los Angeles, 1969, Don "Campbellock" Campbell and The Lockers',
    music: 'funk, soul, disco funk at 100-120 BPM',
    bpm: [98, 124],
    feel: 'big, joyful, showman energy with sharp freezes; the lock is a sudden stop in a held position, then the groove snaps back',
    moves: [
      m('The Lock', 'continuous up-and-down body motion, then a sudden freeze with knees bent, shoulders up, arms locked'),
      m('Points', 'one arm shoots out to point at a real target (a person, the camera, the floor), with purpose, on the beat'),
      m('Wrist rolls', 'hands roll at the wrists in front of the chest to set up a point or a lock'),
      m('Uplock', 'the lock frozen in its up position: tall, shoulders raised, arms held'),
      m('Stop and Go', 'travel forward in rhythm, freeze on the accent, then go again'),
      m('Give yourself five', 'step out and slap your own palms together low and to the side, palm to palm, not a clap'),
    ],
    never: ['overhead clapping', 'random goofy flailing'],
  },
  {
    key: 'breaking',
    name: 'Breaking (top rock and footwork)',
    origin: 'South Bronx, New York, early 1970s',
    music: 'break beats, funk breaks, boom bap at 105-125 BPM',
    bpm: [100, 128],
    feel: 'confident battle energy: toprock on the feet, a drop into footwork, a frozen pose to finish, eyes on the opponent',
    moves: [
      m('Toprock', 'upright stepping: cross step forward and back with arms opening wide, chest proud, on the beat'),
      m('Indian step', 'toprock with a kick forward and a cross back, arms swinging open'),
      m('Go-down into six-step', 'drops low with hands on the floor and the legs circle around in a steady six-count'),
      m('Chair freeze', 'final pose: one hand and elbow braced on the floor, body tilted, legs held, perfectly still'),
    ],
    never: ['windmills, headspins, flares or flips', 'feet floating off the floor'],
  },
  {
    key: 'krump',
    name: 'Krump',
    origin: 'South Central Los Angeles, early 2000s (from clowning)',
    music: 'hard, aggressive hip hop and trap beats at 70-100 BPM (half-time feel)',
    bpm: [65, 100],
    feel: 'raw, intense, expressive, but controlled power: big stomps and chest pops with a fierce face, never comic',
    moves: [
      m('Stomps', 'heavy, grounded stomps on the beat, knees bent, body low'),
      m('Chest pops', 'the chest punches forward and back sharply, arms held wide'),
      m('Arm swings', 'strong, sweeping arm swings across the body on the accents'),
      m('Jabs', 'short, sharp punches into the air in rhythm, not aimed at anyone'),
    ],
    never: ['hitting anyone', 'cartoon faces or laughing'],
  },
  {
    key: 'house',
    name: 'House',
    origin: 'Chicago and New York clubs, 1980s',
    music: 'house, deep house, afro house, garage at 118-130 BPM',
    bpm: [116, 132],
    feel: 'light, fast, effortless footwork over a rolling chest jack; the upper body stays calm while the feet talk',
    moves: [
      m('Jacking', 'the chest and torso ripple forward and back on every beat, the core of house'),
      m('Heel-toe shuffle', 'feet slide out on the heels and back on the toes, travelling side to side'),
      m('Loose legs', 'a kick out and a quick, loose swing of the leg back in, on the beat'),
      m('Skate', 'gliding side to side as if on skates, one foot brushing past the other'),
      m('Pas de bourrée', 'quick three-step: behind, side, front, travelling smoothly'),
    ],
    never: ['heavy stomping', 'jumping in place'],
  },
  {
    key: 'waacking',
    name: 'Waacking',
    origin: 'LA gay clubs of the 1970s disco era',
    music: 'disco, nu-disco, dance-pop, funk at 110-130 BPM',
    bpm: [108, 132],
    feel: 'theatrical arm whips and poses; strong, glamorous, in total control, eyes to the lens on the pose',
    moves: [
      m('Arm whips', 'one forearm whips over the shoulder and down in a fast circle, on the beat'),
      m('Pose', 'freezes into a striking, glamorous pose on the accent, chin up'),
      m('Walk-out', 'struts forward on the beat with arm whips flowing'),
    ],
    never: ['floppy arm flailing'],
  },
  {
    key: 'vogue',
    name: 'Vogue',
    origin: 'Harlem ballroom scene, 1980s',
    music: 'ballroom beats, house, dance-pop at 115-130 BPM',
    bpm: [112, 132],
    feel: 'precise, fierce, fashion-editorial; every hand shape and pose is exact, attitude in the eyes',
    moves: [
      m('Hand performance', 'the hands frame the face and draw sharp, elegant shapes around the head'),
      m('Catwalk', 'one foot crossing in front of the other, hips swinging, shoulders back, eyes fixed forward'),
      m('Pose', 'snaps into a sharp, angular editorial pose on the beat'),
    ],
    never: ['dips or death drops to the floor'],
  },
  {
    key: 'dancehall',
    name: 'Dancehall',
    origin: 'Kingston, Jamaica, 1990s to now',
    music: 'dancehall, bashment at 90-105 BPM',
    bpm: [86, 108],
    feel: 'grounded and rhythmic, knees bent, the whole crew moving as one on the step called in the song',
    moves: [
      m('Bogle', 'the body rolls from the chest down through the hips while the arms rise and wave alternately overhead'),
      m('Gully Creeper', 'a smooth creeping walk: knees lift alternately, arms swing loose, upper body leaning back'),
      m('Pon di River', 'feet together, the dancer hops lightly side to side as if crossing stepping stones, arms balancing'),
      m('Row the Boat', 'hands and feet make a rowing motion together in rhythm'),
      m('Sesame Street', 'a crew step done in unison, side to side, arms swinging in time'),
    ],
    never: ['dutty wine head spins', 'anything sexual'],
  },
  {
    key: 'afrobeats',
    name: 'Afrobeats',
    origin: 'Lagos and Accra street and party scenes, 2010s to now',
    music: 'afrobeats, afropop, afroswing at 98-112 BPM',
    bpm: [95, 114],
    feel: 'relaxed, joyful, rhythmic footwork with a smooth upper body; cool confidence, not cartoonish',
    moves: [
      m('Azonto', 'knee bends with hip movement while the hands mime everyday actions in rhythm (Ghana)'),
      m('Shaku Shaku', 'arms swing wide across the body with a shuffling, leaning step (Nigeria)'),
      m('Zanku (Legwork)', 'fast footwork: one leg kicks out and back while the other foot steps, alternating (Nigeria)'),
      m('Gwara Gwara', 'one leg lifts and swings out in a circle while the arm on the same side rolls with it (South Africa)'),
    ],
    never: ['tribal stereotypes', 'mocking anyone'],
  },
  {
    key: 'amapiano',
    name: 'Amapiano',
    origin: 'Gauteng townships, South Africa, 2010s to now',
    music: 'amapiano, private school piano at 108-116 BPM with the log drum',
    bpm: [105, 118],
    feel: 'laid-back, low to the ground, smooth log-drum bounce; footwork is slick and the face stays cool',
    moves: [
      m('Log-drum bounce', 'shoulders and knees bounce softly on the log drum, upper body relaxed and leaning back'),
      m('Gwara Gwara', 'one leg lifts and swings out in a circle while the arm on the same side rolls with it'),
      m('Vosho', 'a smooth, sudden drop into a deep squat on the accent and a controlled rise back up'),
      m('Slow shuffle', 'small sliding shuffle steps side to side, hips loose, almost lazy'),
    ],
    never: ['fast hyper jumping', 'anything sexual'],
  },
  {
    key: 'drill',
    name: 'Drill movement',
    origin: 'Chicago, London and New York drill scenes, 2010s to now',
    music: 'drill at 138-146 BPM, moved to in half time (about 70)',
    bpm: [130, 150],
    feel: 'menacing, minimal, half-time: slow shoulder-led bounces and glides, heavy presence, never cheerful',
    moves: [
      m('Half-time bounce', 'slow, heavy bounce on every other beat, shoulders rolling, chin down'),
      m('Shoulder glide', 'steps side to side while the shoulders lead the movement smoothly'),
      m('Step-through', 'a slow, confident step forward toward the lens on the downbeat, then a pause'),
    ],
    never: ['hand signs or gestures of any kind', 'twerking', 'smiling or bouncing cheerfully'],
  },
  {
    key: 'trap_rap',
    name: 'Trap and rap grooves',
    origin: 'Atlanta and US rap scenes, 2000s to now',
    music: 'trap, southern rap at 130-160 BPM (half time 65-80)',
    bpm: [125, 165],
    feel: 'laid-back, cool, half-time: the groove sits in the shoulders and knees, effortless and confident',
    moves: [
      m('Milly Rock', 'the body rocks side to side while one arm sweeps out and around in a smooth arc'),
      m('Woah', 'freeze sharply on the bass hit with arms out, then bounce back as if off a wall'),
      m('Dougie', 'smooth lean and shoulder sway, one hand passing over the head as the body rocks'),
      m('Two-step', 'step side to side, the trailing foot taps in, shoulders swing with it'),
    ],
    never: ['overhead clapping', 'dabbing', 'flossing'],
  },
  {
    key: 'pop_choreo',
    name: 'Pop and K-pop choreography',
    origin: 'studio choreography for pop and K-pop videos',
    music: 'pop, K-pop, dance-pop at 100-130 BPM',
    bpm: [96, 132],
    feel: 'sharp unison formation choreography: everyone hits the same accent at the same instant, clean lines, a strong ending pose',
    moves: [
      m('Unison hit', 'the whole group snaps into the same sharp arm and body shape on the accent'),
      m('Isolations', 'only the chest, shoulders or head moves, cleanly, while the rest of the body holds'),
      m('Formation change', 'dancers walk smoothly into new positions in rhythm without breaking the line'),
      m('Point-and-hit', 'one arm points out on the beat and the body hits into it, then the next count'),
      m('Body wave', 'a smooth wave travels from head to hips, controlled, not sexual'),
    ],
    never: ['out-of-sync dancers', 'aerobics-style moves'],
  },
  {
    key: 'rnb_smooth',
    name: 'R&B smooth grooves',
    origin: 'R&B and neo-soul videos, 1990s to now',
    music: 'R&B, neo-soul, slow jams at 60-95 BPM',
    bpm: [58, 96],
    feel: 'slow, smooth and sensual in tone but never sexual: small grooves, body waves, held looks',
    moves: [
      m('Slow two-step', 'relaxed side-to-side step, shoulders rolling softly'),
      m('Body wave', 'a slow wave from the chest to the hips'),
      m('Shoulder roll', 'slow alternating shoulder rolls, head tilted, eyes on the lens'),
    ],
    never: ['fast jumping', 'anything sexual'],
  },
  {
    key: 'reggaeton',
    name: 'Reggaeton and Latin urban',
    origin: 'Puerto Rico and Latin urban scenes, 2000s to now',
    music: 'reggaeton, dembow, Latin trap at 88-100 BPM',
    bpm: [85, 102],
    feel: 'steady dembow bounce with smooth hips and confident footwork, grounded and rhythmic',
    moves: [
      m('Dembow bounce', 'knees bounce on the dembow rhythm, hips swaying side to side'),
      m('Side step with arm sweep', 'step side to side while one arm sweeps across the body on the beat'),
      m('Shoulder shimmy', 'quick, small alternating shoulder shakes on the accent'),
    ],
    never: ['perreo or grinding', 'anything sexual'],
  },
  {
    key: 'jookin',
    name: 'Memphis jookin',
    origin: 'Memphis, Tennessee, 1980s to now (from gangsta walk)',
    music: 'Memphis rap, crunk, trap at 70-90 BPM or half time',
    bpm: [68, 95],
    feel: 'smooth, gliding, light on the feet; toes and ankles carry the move',
    moves: [
      m('Gangsta walk', 'a bouncing, gliding walk with knees rising and the body leaning back slightly'),
      m('Glide', 'feet slide smoothly across the floor, the body staying level as if on ice'),
      m('Toe stand', 'rises briefly onto the toes and holds, perfectly balanced, then glides on'),
    ],
    never: ['hand signs of any kind'],
  },
  {
    key: 'performance',
    name: 'Rock and band performance',
    origin: 'rock, indie, punk and band videos',
    music: 'rock, indie, punk, alternative at any tempo',
    bpm: [60, 200],
    feel: 'no choreography: real performance energy, the crowd and band move naturally to the music',
    moves: [
      m('Head nod to the beat', 'heads nod in time, natural, not exaggerated'),
      m('Crowd jump on the chorus', 'the crowd jumps together on the downbeat of the chorus'),
      m('Lean into it', 'the performer leans into the moment, eyes closed, feeling the song'),
    ],
    never: ['choreographed dance routines', 'clapping in unison'],
  },
]);

// Styles danced as freestyle (a cypher or a battle: each dancer rides the
// beat their own way) rather than as one unison routine.
const FREESTYLE = new Set(['hiphop_freestyle', 'popping', 'breaking', 'krump', 'house', 'jookin', 'performance']);
export function isFreestyle(key) { return FREESTYLE.has(String(key || '')); }

const BY_KEY = new Map(DANCE_STYLES.map((s) => [s.key, s]));
export const STYLE_KEYS = Object.freeze(DANCE_STYLES.map((s) => s.key));

export function styleByKey(key) {
  return BY_KEY.get(String(key || '')) || null;
}

/** The style's moves, keeping only names that really belong to it (case-insensitive). */
export function movesFrom(style, names = []) {
  if (!style) return [];
  const want = names.map((n) => String(n || '').toLowerCase().trim()).filter(Boolean);
  const picked = style.moves.filter((mv) => want.includes(mv.name.toLowerCase()));
  return picked.length >= 2 ? picked : style.moves.slice(0, 3);
}

// Words a creator might write in a scene or brief to ask for a style.
// Unambiguous names count on their own; words that also mean something else
// ("breaking waves", "school lockers", "a party popper", "Vogue magazine",
// "a freestyle rap") count only right next to a dance word
// (Codex review on PR 139).
const NAMED = [
  ['popping', /\b(pop(ping)? ?(and|&|n'?) ?lock(ing)?|boogaloo|tutting)\b/i, false],
  ['popping', /\b(popping|poppers?|animation)\b/i, true],
  ['locking', /\bcampbellock\b/i, false],
  ['locking', /\b(locking|lockers?)\b/i, true],
  ['breaking', /\b(breakdanc\w*|b-?boy\w*|b-?girl\w*|toprock\w*)\b/i, false],
  ['breaking', /\b(breaking|breakers)\b/i, true],
  ['krump', /\bkrump\w*\b/i, false],
  ['waacking', /\bwh?aack(ing|ers?)\b/i, false],
  ['vogue', /\bvoguing\b/i, false],
  ['vogue', /\bvogue\b/i, true],
  ['house', /\bhouse danc\w*\b/i, false],
  ['dancehall', /\bdancehall\b/i, false],
  ['amapiano', /\bamapiano\b/i, false],
  ['afrobeats', /\bafro ?beats?\b|\bazonto\b|\bshaku shaku\b|\bzanku\b/i, false],
  ['jookin', /\bjook(in|ing)\b/i, false],
  ['pop_choreo', /\bk-?pop\b/i, false],
  ['hiphop_freestyle', /\bfreestyl\w*\b/i, true],
];

/** A style the creator named in their own words, or null. */
export function styleNamedIn(text = '') {
  const t = String(text || '');
  for (const [key, re, needsContext] of NAMED) {
    if (!needsContext ? re.test(t) : nextToDance(re).test(t)) return styleByKey(key);
  }
  return null;
}

// "locking routine", "a breaking battle", "dancing locking", "freestyle
// cypher": the word must sit right beside a dance word, not just anywhere in
// a dance scene ("dancers by the lockers" is a hallway, not locking).
function nextToDance(re) {
  const word = re.source.replace(/^\\b/, '').replace(/\\b$/, '');
  const after = '(danc\\w*|routines?|crews?|battles?|cyphers?|moves?|sessions?|style|combos?|showcase)';
  const before = '(danc\\w*|does|doing|do|into|of|some|style)';
  return new RegExp(`\\b${word}\\s+${after}\\b|\\b${before}\\s+(the\\s+|some\\s+)?${word}\\b`, 'i');
}

/** Best style for a tempo alone (used when the read is unavailable). */
export function styleForTempo(bpm) {
  const t = Number(bpm);
  if (!(t > 0)) return styleByKey('hiphop_freestyle');
  const order = ['hiphop_freestyle', 'afrobeats', 'amapiano', 'house', 'trap_rap', 'rnb_smooth'];
  return order.map(styleByKey).find((s) => t >= s.bpm[0] && t <= s.bpm[1]) || styleByKey('hiphop_freestyle');
}

/** The library as the choreographer reads it. */
export function libraryText() {
  return DANCE_STYLES.map((s) => `${s.key} = ${s.name} (${s.origin}; ${s.music}). Moves: ${s.moves.map((mv) => mv.name).join('; ')}.`).join('\n');
}
