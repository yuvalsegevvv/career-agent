import { useState } from 'react';
import { SKILL_STATUSES, type SkillRow, type SkillStatus } from '../../../shared/types';
import { CATEGORY_LABEL, KIND_LABEL, STATUS_HELP, STATUS_LABEL } from '../labels';
import { boardColumns, easeDots, parseFolded, useSetSkillStatus } from '../skills';

const FOLD_KEY = 'skills.board.folded';

/** Notion / Airtable-style kanban: one column per status, drag a card to change its status. */
export function SkillBoard({ rows, onOpen }: { rows: SkillRow[]; onOpen: (id: number) => void }) {
  const set = useSetSkillStatus();
  const [folded, setFolded] = useState<SkillStatus[]>(() => parseFolded(localStorage.getItem(FOLD_KEY), SKILL_STATUSES));
  const [over, setOver] = useState<SkillStatus | null>(null);
  const toggle = (s: SkillStatus) => setFolded((f) => {
    const next = f.includes(s) ? f.filter((x) => x !== s) : [...f, s];
    localStorage.setItem(FOLD_KEY, JSON.stringify(next));
    return next;
  });

  // while a move is being saved, show the card in its new column already
  const moving = set.isPending ? set.variables : null;
  const shown = moving ? rows.map((r) => (r.id === moving.id ? { ...r, status: moving.status } : r)) : rows;
  const columns = boardColumns(shown, SKILL_STATUSES);

  const drop = (status: SkillStatus, e: React.DragEvent) => {
    e.preventDefault();
    setOver(null);
    const id = Number(e.dataTransfer.getData('text/plain'));
    const row = rows.find((r) => r.id === id);
    if (row && row.status !== status) set.mutate({ id, status });
  };

  return (
    <>
      {set.isError && <div className="banner banner-error">Status not saved: {set.error.message}</div>}
      <div className="board">
        {columns.map(({ status, rows: cards }) => {
          const isFolded = folded.includes(status);
          return (
            <section
              key={status}
              className={`board-col st-${status}${isFolded ? ' folded' : ''}${over === status ? ' drop-over' : ''}`}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== status) setOver(status); }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
              onDrop={(e) => drop(status, e)}
              aria-label={`${STATUS_LABEL[status]}: ${cards.length} skills`}
            >
              <button className="board-head" onClick={() => toggle(status)} title={`${STATUS_HELP[status]} – click to ${isFolded ? 'open' : 'fold'}`}>
                <span className="st-dot" /> <span className="board-title">{STATUS_LABEL[status]}</span>
                <span className="board-count">{cards.length}</span>
              </button>
              {!isFolded && (
                <div className="board-cards">
                  {cards.map((r) => (
                    <button
                      key={r.id}
                      className={'board-card' + (moving?.id === r.id ? ' saving' : '')}
                      draggable
                      onDragStart={(e) => { e.dataTransfer.setData('text/plain', String(r.id)); e.dataTransfer.effectAllowed = 'move'; }}
                      onClick={() => onOpen(r.id)}
                      title="Click to open · drag to another column to change the status"
                    >
                      <div className="board-card-title">
                        {r.rank && <span className="muted">#{r.rank} </span>}{r.name}
                        {r.notes && <span className="note-mark" title="has notes"> ✎</span>}
                      </div>
                      <div className="board-card-props">
                        {r.category && <span className={'cat cat-' + r.category}>{CATEGORY_LABEL[r.category] ?? r.category}</span>}
                        {r.kind && <span className="tag">{KIND_LABEL[r.kind]}</span>}
                        {r.recentlyPlanned && <span className="tag">recent plan</span>}
                      </div>
                      <div className="board-card-stats small muted">
                        <span title="companies asking">🏢 {r.companiesAll}</span>
                        {r.ease != null && <span className="dots" title={`ease for you ${r.ease}/5`}>{easeDots(r.ease)}</span>}
                        {!!r.aiRelevance && <span title={`AI-workflow relevance ${r.aiRelevance}/3`}>{'⚡'.repeat(r.aiRelevance)}</span>}
                      </div>
                    </button>
                  ))}
                  {!cards.length && <p className="board-empty small muted">Drop a skill here</p>}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
