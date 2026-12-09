import { useEffect, useState } from 'react';
import { relativeTime } from '../api';
import { useSetSkillNotes } from '../skills';

/** The skill's own "page" (like a Notion page body): free text, saved when you leave the box or press Ctrl+Enter. */
export function NotesEditor({ id, notes, updatedAt, rows = 6 }: { id: number; notes: string | null; updatedAt: string | null; rows?: number }) {
  const save = useSetSkillNotes();
  const [draft, setDraft] = useState(notes ?? '');
  useEffect(() => { setDraft(notes ?? ''); }, [id, notes]);       // another skill opened, or saved elsewhere
  const dirty = draft.trim() !== (notes ?? '').trim();
  const commit = () => { if (dirty && !save.isPending) save.mutate({ id, notes: draft }); };

  return (
    <div className="notes">
      <textarea
        value={draft}
        rows={rows}
        maxLength={20000}
        placeholder="Your notes: what you learned, useful links, what to try next…"
        aria-label="Notes"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commit(); } }}
      />
      <div className="notes-status small muted">
        {save.isPending ? 'Saving…'
          : save.isError ? <span className="error-text">Not saved: {save.error.message}</span>
          : dirty ? 'Unsaved – saves when you click outside (or Ctrl+Enter)'
          : updatedAt ? `Saved · ${relativeTime(updatedAt)}` : ''}
      </div>
    </div>
  );
}
