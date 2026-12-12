/** A project title from the first words of an idea, so beginners can skip naming. */
export function titleFromIdea(text) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').slice(0, 6).join(' ');
  const clean = words.replace(/[.,;:!?]+$/, '');
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1, 80) : '';
}
