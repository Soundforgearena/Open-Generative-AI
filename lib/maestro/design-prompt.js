// The AI character design prompt (anime model sheet) for "Make my cartoon".
const clean = (s, n) => String(s || '').replace(/[\r\n]+/g, ' ').replace(/[[\]{}<>]/g, '').trim().slice(0, n);

export function designPrompt({ name, role, gender, looks, fromPicture = false } = {}) {
  const who = gender === 'f' ? 'woman' : gender === 'm' ? 'man' : 'person';
  return [
    fromPicture
      ? `Redraw the person or character in the reference picture as an original anime character, keeping their face shape, skin tone, hair and clothing recognisable.`
      : `An original anime character: a ${who}${role ? `, ${clean(role, 80)}` : ''}.`,
    looks ? `Look: ${clean(looks, 400)}.` : '',
    'Character design sheet: full body standing pose, front view, with a head-and-shoulders close-up beside it, on a plain light grey background, even studio light.',
    `Expression: confident, natural. The character's name is ${clean(name, 40) || 'unnamed'} (do not write it).`,
  ].filter(Boolean).join(' ');
}
