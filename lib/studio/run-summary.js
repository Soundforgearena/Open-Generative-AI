// The message shown after making stills or takes. Plain wording for every
// mix of ready, blocked (content check) and failed scenes.

const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/**
 * kind: 'still' | 'take'. made: finished scenes. blocked: scenes stopped by
 * the content check (their window explains why). failed: other failures
 * (always refunded).
 */
export function runSummary({ kind = 'still', made = 0, blocked = 0, failed = 0, elsewhere = 0 }) {
  const thing = kind === 'still' ? ['preview picture', 'preview pictures'] : ['new video', 'new videos'];
  const next = kind === 'still' ? `It's in the scene now. If ${made === 1 ? 'it looks' : 'they look'} good, press "Looks good, make it move" to make the video.` : `It replaces the old one in the scene and in your finished video. Press play to watch ${made === 1 ? 'it' : 'them'}.`;
  const parts = [];
  if (made) parts.push(`${made === 1 ? (kind === 'still' ? 'Preview picture' : 'New video') : `${made} ${thing[1]}`} ready.`);
  if (blocked) {
    parts.push(blocked === 1
      ? `${made ? 'One scene' : 'This scene'} needs a change to fit our content policy, so it wasn't made and nothing was charged. A safe version is waiting for you to review.`
      : `${blocked} scenes need a change to fit our content policy, so they weren't made and nothing was charged. Safe versions are waiting for you to review.`);
  }
  if (failed) {
    parts.push(`${n(failed, 'scene', 'scenes')} couldn't be ${kind === 'still' ? 'made' : 'finished'} this time. Your credits for ${failed === 1 ? 'it were' : 'them were'} returned; try ${failed === 1 ? 'it' : 'them'} again.`);
  }
  if (elsewhere) {
    parts.push(elsewhere === 1
      ? `${made || failed || blocked ? 'One scene' : 'This scene'} was not remade: it is still being made (on this device or another one), so nothing was charged. If it doesn't show up within a minute, press Remake again.`
      : `${elsewhere} scenes were not remade: they are still being made (on this device or another one), so nothing was charged. If they don't show up within a minute, try again.`);
  }
  if (made) parts.push(next);
  if (!parts.length) return kind === 'still' ? 'Nothing was made.' : 'Generation complete.';
  return parts.join(' ');
}
