/** Writing and scoring. */
export const WRITE = 'claude-sonnet-5-5';
/** Short, high-volume work such as tagging replies. */
export const FAST = 'claude-haiku-5-5';

export type ModelId = typeof WRITE | typeof FAST;
