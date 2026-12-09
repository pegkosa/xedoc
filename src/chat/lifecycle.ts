import type { ChatState } from './state';
import type { ThreadTokenUsageUpdatedNotification } from '../protocol/v2/ThreadTokenUsageUpdatedNotification';
import type { Turn } from '../protocol/v2/Turn';
export interface ChatLifecycle {
  authorize?(state: ChatState, phase: 'new' | 'resume' | 'turn'): Promise<void>;
  before(state: ChatState): Promise<void>;
  started(state: ChatState, turnId: string): Promise<void>;
  usage(state: ChatState, event: ThreadTokenUsageUpdatedNotification): Promise<void>;
  finish(state: ChatState, turn: Turn): Promise<void>;
  abort(threadId?: string): void;
}
