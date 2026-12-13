import type { ChatRow, ChatState } from './state';

/** 0.8.0: what runs now in a chat. Two pills: tasks (commands and tools still running) and agents (Codex's
 *  sub-agents of this answer, running or done). Each entry has a short title that sums up the work and a short
 *  line with what exactly runs. A click goes to its step (target). */
export interface ChatTask { id: string; name: string; kind: 'command' | 'tool' | 'agent'; /** What exactly runs or what it does, short. */ about: string; /** Show the line as code (a command). */ code?: boolean; detail?: string; target?: string; running: boolean; /** 0.8.0: a background command that can be stopped alone. */ processId?: string }

const short = (text: string, max = 70): string => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > max ? `${line.slice(0, max - 1)}…` : line; };
/** The command without the shell wrapper Codex adds: /bin/bash -lc "npm test" -> npm test. */
export function plainCommand(command: string): string {
  let text = command.trim();
  const wrapped = /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(text); if (wrapped) text = wrapped[2]!;
  return text.replace(/^(?:[A-Z_][A-Z0-9_]*=\S+\s+)+/, '').trim();
}
/** A short title for a command, from its program. */
export function commandTitle(command: string): string {
  const text = plainCommand(command); const words = text.split(/\s+/); const program = (words[0] ?? '').split('/').pop()!.toLowerCase(); const rest = words.slice(1).join(' ').toLowerCase();
  if (/^(npm|pnpm|yarn|bun)$/.test(program)) {
    if (/^(run )?(test|tests|vitest|jest)\b/.test(rest) || rest === 't') return 'Running the tests';
    if (/^(run )?(build|compile|package)\b/.test(rest)) return 'Building';
    if (/^(i|install|ci|add)\b/.test(rest)) return 'Installing packages';
    if (/^(run )?(dev|start|serve|watch)\b/.test(rest)) return 'Running the app';
    if (/^(run )?lint\b/.test(rest)) return 'Checking the code';
    return 'Running a script';
  }
  if (/^(pytest|jest|vitest|ctest|mocha|tox|nose2|phpunit)$/.test(program) || /^(cargo|go|dotnet|mvn|gradle|gradlew|make) test\b/.test(`${program} ${rest}`)) return 'Running the tests';
  if (/^(make|ninja|cmake|cargo|gradle|gradlew|mvn|msbuild|tsc|gcc|g\+\+|clang|devtool|kas)$/.test(program)) return 'Building';
  if (/^(rg|grep|egrep|ag|ack|find|fd|locate)$/.test(program)) return 'Searching the code';
  if (/^(cat|head|tail|less|sed|nl|bat|awk)$/.test(program)) return 'Reading files';
  if (/^(ls|tree|du)$/.test(program)) return 'Listing files';
  if (program === 'git') return 'Using Git';
  if (/^(pip|pip3|apt|apt-get|brew|conda|uv)$/.test(program) && /\binstall\b/.test(rest)) return 'Installing packages';
  if (/^(curl|wget)$/.test(program)) return 'Downloading';
  if (/^(docker|podman)$/.test(program)) return 'Running a container';
  if (program === 'sleep') return 'Waiting';
  if (/^(python|python3|node|deno|ruby|perl|bash|sh|pwsh|powershell)$/.test(program)) return 'Running a script';
  return 'Running a command';
}
function rowTask(row: ChatRow, cwd: string): { name: string; about: string; code: boolean } {
  const step = row.step, command = row.title.startsWith('Command · ') ? row.title.slice('Command · '.length) : undefined;
  if (step?.kind === 'search') return { name: 'Searching the code', about: short(step.detail), code: false };
  if (step?.kind === 'read') return { name: 'Reading files', about: short(step.detail.split(', ').map(path => path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path).join(', ')), code: false };
  if (step?.kind === 'list') return { name: 'Listing files', about: short(step.detail), code: false };
  if (step?.kind === 'edit') return { name: 'Editing files', about: short(step.detail), code: false };
  if (step?.kind === 'web') return { name: 'Searching the web', about: short(step.detail), code: false };
  if (step?.kind === 'tool' || row.title.startsWith('Tool · ')) { const [server = '', tool = ''] = (step?.detail ?? row.title.slice('Tool · '.length)).split(' / '); return { name: `Using ${server || 'a tool'}`, about: short(tool || server), code: false }; }
  const text = plainCommand(step?.input ?? command ?? step?.detail ?? row.title);
  return { name: commandTitle(text), about: short(text), code: true };
}
export function chatTasks(state: ChatState): ChatTask[] {
  const tasks: ChatTask[] = [];
  // Background commands first: they can outlive their step and the answer, and each can be stopped alone.
  const background = new Set<string>();
  for (const terminal of state.terminals ?? []) {
    const row = state.rows.find(item => item.id.endsWith(`/${terminal.itemId}`)); if (row) background.add(row.id);
    const text = plainCommand(terminal.command);
    tasks.push({ id: `terminal:${terminal.processId}`, name: commandTitle(text), kind: 'command', about: short(text), code: true, detail: 'runs in the background', ...(row ? { target: row.id } : {}), running: true, processId: terminal.processId });
  }
  if (!state.running) return tasks;
  for (const row of state.rows) {
    if (row.kind !== 'tool' || row.status !== 'running' || row.title.startsWith('Agents · ') || background.has(row.id)) continue;
    const { name, about, code } = rowTask(row, state.cwd);
    tasks.push({ id: row.id, name, kind: row.step?.kind === 'run' || row.title.startsWith('Command') ? 'command' : 'tool', about, code, target: row.id, running: true });
  }
  return tasks;
}
export function chatAgents(state: ChatState): ChatTask[] {
  if (!state.running) return [];
  const lastAgentRow = [...state.rows].reverse().find(row => row.kind === 'tool' && row.title.startsWith('Agents · '));
  let number = 0; const agents: ChatTask[] = [];
  for (const [id, running] of Object.entries(state.agents ?? {})) {
    number++;
    const info = state.agentInfo?.[id]; const raw = info?.path.split('/').filter(Boolean).at(-1);
    // Title: the agent's name made readable (workspace_layout -> Workspace layout). Line: the first sentence of its
    // task while it runs, its last message when it is done.
    const name = raw ? raw.replace(/[_-]+/g, ' ').replace(/^\w/, letter => letter.toUpperCase()) : `Agent ${number}`;
    const text = (!running && info?.message) || info?.prompt || info?.message || '';
    const first = text.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/)[0] ?? '';
    agents.push({ id: `agent:${id}`, name, kind: 'agent', about: short(first, 70) || (running ? 'Working' : 'Done'), ...(info?.model ? { detail: info.model } : {}), ...(lastAgentRow ? { target: lastAgentRow.id } : {}), running });
  }
  return agents;
}
/** The tasks pill counts the running commands and tools. */
export function taskCount(state: ChatState): number { return chatTasks(state).length; }
/** The agents pill counts the running agents (it stays, grey, at 0 while the answer runs). */
export function agentCount(state: ChatState): number { return chatAgents(state).filter(agent => agent.running).length; }
