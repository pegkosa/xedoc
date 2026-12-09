export const EMPTY_CHAT_TIPS=[
 'Start a message with # to save a rule for every chat.',
 'Type / for commands.',
 'Shift+Tab changes the mode.',
] as const;
export function emptyChatTip(index:number):string {return EMPTY_CHAT_TIPS[((Math.trunc(index)%EMPTY_CHAT_TIPS.length)+EMPTY_CHAT_TIPS.length)%EMPTY_CHAT_TIPS.length]!;}
