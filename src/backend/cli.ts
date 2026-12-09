export const TESTED_CODEX_VERSIONS: readonly string[] = ['0.173.0'];
export const CODEX_RELEASES_URL = 'https://github.com/openai/codex/releases';
export const CODEX_INSTALL_COMMAND = `npm install -g @openai/codex@${TESTED_CODEX_VERSIONS[0]}`;
export const CODEX_INSTALL_HELP = `Install the Codex CLI separately: ${CODEX_INSTALL_COMMAND} (requires Node.js), use the official release page ${CODEX_RELEASES_URL}, or ask your IT team. Then choose Set Codex path… or Try again.`;
export const UNTESTED_CODEX_WARNING = 'This Codex version was not tested with Xedoc; some features may not work';
export function isTestedCodexVersion(version: string): boolean { return TESTED_CODEX_VERSIONS.includes(version); }
