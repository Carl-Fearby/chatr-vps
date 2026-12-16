const DRAFT_TTL_MS = 3500;

const drafts = new Map<string, { text: string; updatedAt: number }>();

export function setWidgetDraft(guestId: string, text: string): void {
  if (!guestId) return;
  if (!text) {
    drafts.delete(guestId);
    return;
  }
  drafts.set(guestId, { text: text.slice(0, 1000), updatedAt: Date.now() });
}

export function clearWidgetDraft(guestId: string): void {
  drafts.delete(guestId);
}

export function getWidgetDraft(guestId: string): string | null {
  const draft = drafts.get(guestId);
  if (!draft) return null;
  if (Date.now() - draft.updatedAt > DRAFT_TTL_MS) {
    drafts.delete(guestId);
    return null;
  }
  return draft.text;
}
