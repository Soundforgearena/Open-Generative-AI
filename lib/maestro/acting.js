// How a cartoon character acts a feeling: preparation, action, settle.
// Used in the scene text Maestro hands to the Studio, which makes both the
// still and the moving take, so each line names one readable pose.
//
// Adapted from Animation Principles by Dylan Tarre, MIT
// (https://github.com/dylantarre/animation-principles); see
// THIRD_PARTY_NOTICES.md.

const ACTING = {
  neutral: 'eyes shift first, then the head follows; weight on one leg',
  happy: 'dips slightly, then opens up tall with lifted chest and bright eyes, and settles',
  sad: 'a slow breath out, shoulders sink, head drops last and stays down',
  angry: 'pulls back, brows drop first, then leans in hard and holds, fists tight',
  surprised: 'a tiny squash down, then springs up tall with wide eyes; hair settles late',
  worried: 'eyes dart first, shoulders creep up, one hand drifts to the chest',
  smug: 'slow lean back, chin lifts, one brow rises last, held pose',
  suspicious: 'eyes narrow first, then the head turns slowly, body angled away',
  embarrassed: 'looks away first, shoulders fold in, a hand goes to the back of the neck',
  bored: 'weight slumps to one hip, eyelids drop, head tips late',
  sarcastic: 'eyes roll first, head follows in a lazy arc, one shoulder lifts and drops',
  scared: 'freezes, then recoils with weight on the back foot; hair and clothes follow late',
  content: 'a slow breath in, shoulders ease down, soft smile arrives last',
  determined: 'eyes lock first, weight sinks, then the body drives forward and plants',
};

/** Acting note for an expression; unknown ones act neutral. */
export function actingFor(expression) {
  return Object.hasOwn(ACTING, expression) ? ACTING[expression] : ACTING.neutral;
}
