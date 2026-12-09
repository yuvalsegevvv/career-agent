import { SKILL_STATUSES, type SkillStatus } from '../../../shared/types';
import { STATUS_HELP, STATUS_LABEL } from '../labels';
import { useSetSkillStatus } from '../skills';

/** Dropdown that changes a skill's status right away (saved via the API, recorded in the status history). */
export function StatusSelect({ id, status, compact }: { id: number; status: SkillStatus; compact?: boolean }) {
  const set = useSetSkillStatus();
  const shown = set.isPending && set.variables?.id === id ? set.variables.status : status;
  return (
    <span className="status-select">
      <select
        className={'status-' + shown + (compact ? ' compact' : '')}
        value={shown}
        disabled={set.isPending}
        title={STATUS_HELP[shown]}
        aria-label="Skill status"
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => set.mutate({ id, status: e.target.value as SkillStatus })}
      >
        {SKILL_STATUSES.map((s) => <option key={s} value={s} title={STATUS_HELP[s]}>{STATUS_LABEL[s]}</option>)}
      </select>
      {set.isError && <span className="error-text small" title={set.error.message}> not saved</span>}
    </span>
  );
}
