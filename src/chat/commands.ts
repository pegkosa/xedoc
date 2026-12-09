export const CHAT_COMMANDS = [
  {id:'new',icon:'add',description:'New chat'},
  {id:'compact',icon:'fold',description:'Summarise the memory now',idle:true,model:true},
  {id:'review',icon:'checklist',description:'Codex reviews your uncommitted changes',idle:true,model:true},
  {id:'diff',icon:'diff',description:'Show the working folder’s Git changes'},
  {id:'plan',icon:'lightbulb',description:'Next message in Plan mode',idle:true},
  {id:'init',icon:'book',description:'Create AGENTS.md for this folder',idle:true,model:true},
  {id:'export',icon:'export',description:'Save this chat as Markdown'},
  {id:'cls',icon:'clear-all',description:'Clear screen (chat continues)'},
  {id:'brief',icon:'list-flat',description:'Group each turn’s steps'},
  {id:'detailed',icon:'list-tree',description:'Show separate folded steps'},
  {id:'status',icon:'pulse',description:'Model, effort, mode, context and account'},
  {id:'memory',icon:'book',description:'Rules Codex remembers in every chat (# in the message box adds one)'},
  {id:'hooks',icon:'symbol-event',description:'Scripts Codex runs by itself; trust them here'},
  {id:'mcp',icon:'plug',description:'MCP servers'},
  {id:'help',icon:'question',description:'All commands'},
] as const;
export type ChatCommand = typeof CHAT_COMMANDS[number]['id'];
export function chatCommand(name: string): typeof CHAT_COMMANDS[number] | undefined { return CHAT_COMMANDS.find(command=>command.id===name); }
export function commandDisabled(name: string, running: boolean): string | undefined {
  const command=chatCommand(name); if(!command) return 'Unknown command';
  if('disabled' in command) return 'coming later';
  if('idle' in command && running) return 'Wait for the running turn';
  return undefined;
}
export function slashQuery(text: string): string | undefined { return /^\/([a-z]*)\s*$/i.exec(text)?.[1]?.toLowerCase(); }
