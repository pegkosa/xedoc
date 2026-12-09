import { escapeHtml } from './escape';
export const icon = (name: string): string => `<i class="codicon codicon-${escapeHtml(name)}" aria-hidden="true"></i>`;
