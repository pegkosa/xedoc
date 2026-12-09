/** 0.6.0 (P7): the @ file picker searches the whole workspace as the user types (before: only the first 2000 files). */
export const MENTION_RESULTS = 200;
export const MENTION_EXCLUDE = '**/{.git,.repo,.svn,.hg,node_modules}/**';
export const MENTION_DELAY_MS = 150;

/**
 * Glob for the typed text: any file whose path contains it, without case.
 * The longest word is searched; VS Code filters the list by the other words.
 * Glob characters the user types match any one character, so they never break the pattern.
 */
export function mentionGlob(value: string): string {
  const words = value.replace(/\\/g, '/').trim().split(/\s+/).filter(Boolean);
  const word = words.reduce((longest, item) => item.length > longest.length ? item : longest, '');
  if (!word) return '**/*';
  const body = [...word].map(char => /[*?[\]{}!]/.test(char) ? '?' : char.toLowerCase() !== char.toUpperCase() ? `[${char.toLowerCase()}${char.toUpperCase()}]` : char).join('');
  return `**/*${body}*`;
}
