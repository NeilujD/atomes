// The Reading Statuses this app writes (reading-status.ts). On its own, so
// that Node can load the New rule (new-volumes.ts) with type stripping alone.
export const statuses = ['unread', 'reading', 'read', 'abandoned'] as const;
export type Status = (typeof statuses)[number];
