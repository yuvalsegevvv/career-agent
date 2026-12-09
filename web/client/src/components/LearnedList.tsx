import { Link } from 'react-router';
import type { LearnedItem } from '../../../shared/types';
import { localDate } from '../api';
import { LEARNED_ICON, LEARNED_LABEL } from '../learned';

/** Things marked done – the weekly plan never suggests them again. */
export function LearnedList({ items, showSkill = true }: { items: LearnedItem[]; showSkill?: boolean }) {
  return (
    <ul className="plain learned">
      {items.map((l) => (
        <li key={l.id}>
          <span className="learned-icon" title={LEARNED_LABEL[l.kind]} aria-label={LEARNED_LABEL[l.kind]}>{LEARNED_ICON[l.kind]}</span>
          {l.url ? <a href={l.url} target="_blank" rel="noopener noreferrer">{l.title}</a> : <span>{l.title}</span>}
          <span className="muted small">
            {showSkill && l.skillId && <> · <Link to={`/skills/${l.skillId}`}>{l.skillName}</Link></>}
            {l.planId && l.weekStart && <> · <Link to={`/history/${l.planId}`}>plan</Link></>}
            {' · '}{localDate(l.doneAt.slice(0, 10))}
          </span>
        </li>
      ))}
    </ul>
  );
}
