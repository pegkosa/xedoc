export const BUILTIN_SECTIONS = ['Pinned', 'Ungrouped', 'Archived chats', 'Other chats', 'Archived'] as const;
// Codex 0.173.0 state/src/lib.rs; confirmed with the real app-server. This
// backend-owned row is distinct from ordinary groups also named Pinned.
export const CODEX_PINNED_SECTION_ID = '01984de2-8f74-7c91-a3b2-5c5e937cf318';
export function isVirtualSectionId(id: string): boolean { return ['pinned:', 'other:', 'archived:'].some(prefix => id.startsWith(prefix)); }
export function protectSectionId(id: string): void {
  if (isVirtualSectionId(id) || id === CODEX_PINNED_SECTION_ID) throw new Error('This built-in section cannot be edited or deleted.');
}
export function builtinSectionName(name: string): boolean { return BUILTIN_SECTIONS.some(value => value.toLocaleLowerCase() === name.trim().toLocaleLowerCase()); }
export function groupNameError(name: string): string | undefined {
  if (!name.trim()) return 'Enter a group name.';
  if (builtinSectionName(name)) return 'Pinned, Ungrouped and Archived chats are built-in sections. Use Pin on a chat, or choose another group name.';
  return undefined;
}
export function validateGroupName(name: string): void {
  const error = groupNameError(name); if (error) throw new Error(error);
}
