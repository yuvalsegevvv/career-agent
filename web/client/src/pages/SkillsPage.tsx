import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { SKILL_STATUSES, type SkillStatus } from '../../../shared/types';
import { SkillBoard } from '../components/SkillBoard';
import { SkillPeek } from '../components/SkillPeek';
import { StatusSelect } from '../components/StatusSelect';
import { CATEGORY_LABEL, KIND_HELP, KIND_LABEL, STATUS_LABEL } from '../labels';
import { easeDots, filterSkills, sortSkills, statusCounts, useSkills, type SkillFilter, type SkillLayout, type SkillView, type SortKey } from '../skills';

const COLUMNS: { key: SortKey | null; label: string; num?: boolean; title?: string }[] = [
  { key: 'rank', label: '#', num: true },
  { key: 'name', label: 'Skill' },
  { key: null, label: 'Category' },
  { key: null, label: 'Kind', title: 'learn = not on your resume · improve = basic · practice = working' },
  { key: 'companies', label: 'Companies', num: true, title: 'companies asking for it (junior-relevant jobs in brackets)' },
  { key: 'ease', label: 'Ease', num: true, title: 'how easy for you, 1–5 (AI-rated against your resume)' },
  { key: 'ai', label: 'AI', num: true, title: 'relevance to AI-assisted coding workflows, 0–3' },
  { key: 'score', label: 'Score', num: true, title: 'demand × gap × ease × (1 + AI relevance)' },
  { key: 'status', label: 'Status' },
];

export function SkillsPage() {
  const { data, error, isLoading } = useSkills();
  const [params, setParams] = useSearchParams();
  const filter: SkillFilter = {
    view: (params.get('view') as SkillView) ?? 'ranked',
    status: (params.get('status') as SkillStatus) ?? 'any',
    q: params.get('q') ?? '',
    category: params.get('cat') ?? 'any',
  };
  const layout: SkillLayout = params.get('layout') === 'board' ? 'board' : 'table';
  const peekId = Number(params.get('peek')) || null;
  const sort = (params.get('sort') as SortKey) ?? 'rank';
  const desc = params.get('dir') ? params.get('dir') === 'desc' : !['rank', 'name', 'status'].includes(sort);

  const set = (k: string, v: string | null) => setParams((p) => { if (v == null || v === '') p.delete(k); else p.set(k, v); return p; }, { replace: true });
  const setSort = (k: SortKey) => setParams((p) => {
    const sameKey = sort === k;
    p.set('sort', k);
    p.set('dir', sameKey ? (desc ? 'asc' : 'desc') : (['rank', 'name', 'status'].includes(k) ? 'asc' : 'desc'));
    return p;
  }, { replace: true });

  const rows = useMemo(() => (data ? sortSkills(filterSkills(data, filter), sort, desc) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, params]);
  const counts = useMemo(() => statusCounts(data ?? []), [data]);
  const categories = useMemo(() => [...new Set((data ?? []).map((r) => r.category).filter(Boolean) as string[])].sort(), [data]);

  const peekRow = peekId ? data?.find((r) => r.id === peekId) : undefined;
  const openPeek = (id: number) => set('peek', String(id));

  if (isLoading) return <p className="muted">Loading skills…</p>;
  if (error) return <div className="banner banner-error">Could not load skills: {error.message}</div>;

  return (
    <section>
      <h1>Skills</h1>
      <p className="muted small">
        Ranked = skills companies ask for that you don't have strongly yet, scored by demand × gap × ease × (1 + AI relevance).
        Postponed, rejected and done skills drop out of the ranking; skills in the last two plans count less unless you set them to
        "learning". Change a status here and the next weekly plan follows it. <strong>Board</strong>: drag a card to another column to change
        its status. Click a skill to open it on the side and keep your own notes.
      </p>

      <div className="toolbar">
        <div className="segmented" role="group" aria-label="Layout">
          <button className={layout === 'table' ? 'on' : ''} onClick={() => set('layout', null)}>▤ Table</button>
          <button className={layout === 'board' ? 'on' : ''} onClick={() => set('layout', 'board')}>▥ Board</button>
        </div>
        <div className="segmented" role="group" aria-label="View">
          <button className={filter.view === 'ranked' ? 'on' : ''} onClick={() => set('view', null)}>Ranked</button>
          <button className={filter.view === 'all' ? 'on' : ''} onClick={() => set('view', 'all')}>All skills</button>
        </div>
        <input type="search" placeholder="Search skills…" value={filter.q} onChange={(e) => set('q', e.target.value)} aria-label="Search skills" />
        <select value={filter.category} onChange={(e) => set('cat', e.target.value === 'any' ? null : e.target.value)} aria-label="Category">
          <option value="any">All categories</option>
          {categories.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c] ?? c}</option>)}
        </select>
      </div>

      <div className="chips" role="group" aria-label="Status filter">
        <button className={filter.status === 'any' ? 'chip on' : 'chip'} onClick={() => set('status', null)}>any status · {data?.length}</button>
        {SKILL_STATUSES.map((s) => (
          <button key={s} className={(filter.status === s ? 'chip on ' : 'chip ') + 'status-' + s} disabled={!counts[s]}
                  onClick={() => set('status', filter.status === s ? null : s)}>
            {STATUS_LABEL[s]} · {counts[s]}
          </button>
        ))}
      </div>

      <p className="muted small">{rows.length} skill{rows.length === 1 ? '' : 's'}</p>
      {layout === 'board' ? <SkillBoard rows={rows} onOpen={openPeek} /> : (
      <div className="table-wrap">
        <table className="clickable skills-table">
          <thead>
            <tr>
              {COLUMNS.map((c) => (
                <th key={c.label} className={(c.num ? 'num' : '') + (c.label === 'Category' ? ' hide-narrow' : '')} title={c.title}>
                  {c.key ? (
                    <button className="th-sort" onClick={() => setSort(c.key!)}>
                      {c.label}{sort === c.key ? (desc ? ' ↓' : ' ↑') : ''}
                    </button>
                  ) : c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} onClick={() => openPeek(r.id)} className={peekId === r.id ? 'selected' : ''}>
                <td className="num muted">{r.rank ?? ''}</td>
                <td>
                  <Link to={`/skills/${r.id}`} onClick={(e) => e.stopPropagation()}>{r.name}</Link>
                  {r.notes && <span className="note-mark" title="has notes"> ✎</span>}
                  {r.recentlyPlanned && <span className="tag" title="in one of the last two weekly plans (score ×0.3)">recent plan</span>}
                  {r.practiceStatus && <span className="tag" title={`practice item: ${r.practiceStatus}`}>{r.practiceKind}</span>}
                </td>
                <td className="hide-narrow">{r.category ? <span className={'cat cat-' + r.category}>{CATEGORY_LABEL[r.category] ?? r.category}</span> : ''}</td>
                <td title={r.kind ? KIND_HELP[r.kind] : undefined}>{r.kind ? KIND_LABEL[r.kind] : <span className="muted">{r.resumeLevel ? `on resume (${r.resumeLevel})` : ''}</span>}</td>
                <td className="num">{r.companiesAll}{r.companiesRelevant ? <span className="muted"> ({r.companiesRelevant})</span> : ''}</td>
                <td className="num dots" title={r.ease != null ? `${r.ease}/5${r.easeNote ? ' – ' + r.easeNote : ''}` : undefined}>{r.ease != null ? easeDots(r.ease) : '—'}</td>
                <td className="num" title={r.aiRelevance != null ? `${r.aiRelevance}/3` : undefined}>{r.aiRelevance ? '⚡'.repeat(r.aiRelevance) : r.aiRelevance === 0 ? <span className="muted">–</span> : '—'}</td>
                <td className="num">{r.score != null ? r.score.toFixed(2) : '—'}</td>
                <td><StatusSelect id={r.id} status={r.status} compact /></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={COLUMNS.length} className="muted">No skills match these filters.</td></tr>}
          </tbody>
        </table>
      </div>
      )}
      {peekRow && <SkillPeek row={peekRow} onClose={() => set('peek', null)} />}
    </section>
  );
}
