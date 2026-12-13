/** 0.8.0: the time next to a message: 24-hour clock today (19:54), the date for older days (12 Dec, or
 *  12 Dec 2025 for another year). The tooltip has both (12 Dec 2026, 19:54). */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function messageTimeLabel(ms: number, now = Date.now()): { text: string; full: string } {
  const at = new Date(ms), today = new Date(now); const two = (n: number): string => String(n).padStart(2, '0');
  const time = `${two(at.getHours())}:${two(at.getMinutes())}`;
  const day = `${at.getDate()} ${MONTHS[at.getMonth()]}`;
  const sameDay = at.toDateString() === today.toDateString();
  return { text: sameDay ? time : at.getFullYear() === today.getFullYear() ? day : `${day} ${at.getFullYear()}`, full: `${day} ${at.getFullYear()}, ${time}` };
}
