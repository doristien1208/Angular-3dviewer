/** How a message to the user is meant: its icon and color follow from it. */
export type MessageTone = 'success' | 'error' | 'warning' | 'info';

/** A short message for the user. */
export interface UserMessage {
  tone: MessageTone;
  text: string;
  /** Stable name of the situation, for hosts that word or route messages themselves. */
  code?: string;
}

/** A question with two or three answers. */
export interface ConfirmRequest {
  message: string;
  title?: string;
  tone?: MessageTone;
  /** The main answer. */
  confirmLabel?: string;
  /** The answer that changes nothing. */
  cancelLabel?: string;
  /** A third answer, shown between the other two. */
  secondaryLabel?: string;
}

export type ConfirmAnswer = 'confirm' | 'secondary' | 'cancel';

/**
 * How the package talks to the user. The host supplies it; nothing in the engine or the panels
 * draws a message itself.
 */
export interface UserInteraction {
  notify(message: UserMessage): void;
  ask(request: ConfirmRequest): Promise<ConfirmAnswer> | ConfirmAnswer;
}
