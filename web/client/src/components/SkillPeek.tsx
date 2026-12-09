import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import type { SkillRow } from '../../../shared/types';
import { CATEGORY_LABEL, KIND_HELP, KIND_LABEL, LEVEL_LABEL } from '../labels';
import { easeDots } from '../skills';
import { NotesEditor } from './NotesEditor';
import { StatusSelect } from './StatusSelect';

/** Notion-style "side peek": the skill's properties + your notes, without leaving the list or board. */
export function SkillPeek({ row, onClose }: { row: SkillRow; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    panel.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const props: [string, React.ReactNode, string?][] = [
    ['Status', <StatusSelect id={row.id} status={row.status} />],
    ['Category', row.category ? <span className={'cat cat-' + row.category}>{CATEGORY_LABEL[row.category] ?? row.category}</span> : '—'],
    ['Kind', row.kind ? KIND_LABEL[row.kind] : '—', row.kind ? KIND_HELP[row.kind] : undefined],
    ['Rank', row.rank ? `#${row.rank} · score ${row.score?.toFixed(2)}` : 'not ranked'],
    ['Companies asking', `${row.companiesAll}${row.companiesRelevant ? ` (${row.companiesRelevant} junior-relevant)` : ''}`],
    ['Jobs', `${row.jobsAll} · ${row.jobsRequired} required`],
    ['Ease for you', row.ease != null ? <span className="dots" title={row.easeNote ?? undefined}>{easeDots(row.ease)}</span> : '—', row.easeNote ?? undefined],
    ['AI relevance', row.aiRelevance != null ? `${'⚡'.repeat(row.aiRelevance)}${row.aiRelevance ? '' : '0'} (${row.aiRelevance}/3)` : '—'],
    ['On your resume', row.resumeLevel ? LEVEL_LABEL[row.resumeLevel] : 'no'],
  ];

  return (
    <div className="peek-backdrop" onClick={onClose}>
      <aside className="peek" ref={panel} tabIndex={-1} role="dialog" aria-label={row.name} onClick={(e) => e.stopPropagation()}>
        <div className="peek-bar">
          <Link to={`/skills/${row.id}`} className="small">Open full page →</Link>
          <button className="quiet" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <h2 className="peek-title">{row.name}</h2>
        <dl className="props">
          {props.map(([k, v, title]) => (
            <div key={k} className="prop" title={title}>
              <dt>{k}</dt><dd>{v}</dd>
            </div>
          ))}
        </dl>
        <h3 className="peek-h">Notes</h3>
        <NotesEditor id={row.id} notes={row.notes} updatedAt={row.notesUpdatedAt} rows={10} />
      </aside>
    </div>
  );
}
