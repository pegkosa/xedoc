/** "# explain in simple terms" -> "explain in simple terms": a "#", a space, then one line of text. Anything else
 *  ("#123 fails", headings "## ...", several lines) is a normal message. No Node imports: the chat page uses it too. */
export const MEMORY_TEXT_LIMIT = 1000;
export function memoryText(message: string): string | undefined {
  const match = /^#[ \t]+(\S[^\n]*)$/.exec(message.trim());
  return match?.[1]?.trim() || undefined;
}
