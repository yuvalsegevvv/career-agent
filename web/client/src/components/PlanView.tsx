import { Link } from 'react-router';
import type { CodingQuest, PlanCheckItem, PlanDetail, PlanSkill, Quest } from '../../../shared/types';
import { localTime, workWeek } from '../api';
import { useToggleProgress } from '../plans';
import { Progress } from './Progress';
import { RichText } from './RichText';
import { StatusSelect } from './StatusSelect';

/** A weekly plan: top skills, the AI quest with tickable steps / criteria, the hand-written coding quest, and the reading list. */
export function PlanView({ plan }: { plan: PlanDetail }) {
  const toggle = useToggleProgress();
  const onToggle = (item: { id: number; done: boolean }) => toggle.mutate({ planId: plan.id, itemId: item.id, done: !item.done });
  const texts = plan.reading.filter((r) => r.type !== 'video');
  const videos = plan.reading.filter((r) => r.type === 'video');

  return (
    <div className="plan">
      <div className="plan-meta">
        <span>Week of {workWeek(plan.weekStart)}</span>
        <span className="muted small">made {localTime(plan.createdAt)}{plan.model ? ` · ${plan.model}` : ''}</span>
      </div>
      <Progress done={plan.completion.done} total={plan.completion.total} />
      {toggle.isError && <div className="banner banner-error">Could not save: {toggle.error.message}</div>}

      <h2>Top 3 skills</h2>
      <div className="skill-cards">
        {plan.topSkills.map((s, i) => <SkillCard key={s.skillId} rank={i + 1} s={s} />)}
      </div>

      {plan.quest && <QuestCard quest={plan.quest} onToggle={onToggle} />}

      {plan.codingQuest && (
        <CodingQuestCard cq={plan.codingQuest} onToggle={onToggle} />
      )}

      {texts.length > 0 && (
        <>
          <h2>Reading <span className="muted small">reading only · {minutes(texts)} min total</span></h2>
          <ul className="checklist reading">
            {texts.map((r) => (
              <CheckItem key={r.id} checked={r.done} onChange={() => onToggle(r)}>
                <a href={r.url} target="_blank" rel="noopener noreferrer">{r.title}</a>
                <span className="muted small"> · {r.minutes} min{r.skillName ? ` · ${r.skillName}` : ''}</span>
                {r.urlOk === false && <span className="pill pill-warn" title={`link check: ${r.urlStatus}`}>link not verified</span>}
                <div className="muted small"><RichText text={r.why} /></div>
              </CheckItem>
            ))}
          </ul>
        </>
      )}

      {videos.length > 0 && (
        <>
          <h2>Watch <span className="muted small">YouTube · {minutes(videos)} min total</span></h2>
          <ul className="checklist reading videos">
            {videos.map((r) => (
              <CheckItem key={r.id} checked={r.done} onChange={() => onToggle(r)}>
                <div className="video">
                  {r.video?.videoId && (
                    <a href={r.url} target="_blank" rel="noopener noreferrer" className="thumb" tabIndex={-1} aria-hidden>
                      <img src={`https://i.ytimg.com/vi/${r.video.videoId}/mqdefault.jpg`} alt="" loading="lazy" width={160} height={90} />
                    </a>
                  )}
                  <div>
                    <a href={r.url} target="_blank" rel="noopener noreferrer">{r.title}</a>
                    <div className="muted small">
                      {r.video?.channel} · {r.minutes} min{r.video?.views != null ? ` · ${compact(r.video.views)} views` : ''}
                      {r.video?.published ? ` · ${r.video.published.slice(0, 4)}` : ''}{r.skillName ? ` · ${r.skillName}` : ''}
                    </div>
                    <div className="muted small"><RichText text={r.why} /></div>
                  </div>
                </div>
              </CheckItem>
            ))}
          </ul>
        </>
      )}
      <p className="muted small">Ticked readings, videos, a finished quest or coding quest and practice marked done are saved as learned – later plans won't suggest them again.</p>
    </div>
  );
}

type OnToggle = (item: PlanCheckItem) => void;

function QuestCard({ quest, onToggle }: { quest: Quest; onToggle: OnToggle }) {
  return (
    <>
      <h2>Quest of the week <span className="muted small">with AI tools</span></h2>
      <article className="quest">
        <header>
          <h3>{quest.title}</h3>
          {quest.estimatedHours != null && <span className="muted small">~{quest.estimatedHours} h</span>}
        </header>
        <p><RichText text={quest.summary} /></p>
        <p><strong>Deliverable:</strong> <RichText text={quest.deliverable} /></p>
        {quest.aiWorkflowAngle && <div className="ai-angle"><strong>AI workflow:</strong> <RichText text={quest.aiWorkflowAngle} /></div>}

        <h4>Steps <span className="muted small">{doneCount(quest.steps)}/{quest.steps.length}</span></h4>
        <ol className="checklist">
          {quest.steps.map((x) => (
            <CheckItem key={x.id} checked={x.done} onChange={() => onToggle(x)}><RichText text={x.text} /></CheckItem>
          ))}
        </ol>

        <h4>Done when <span className="muted small">{doneCount(quest.criteria)}/{quest.criteria.length}</span></h4>
        <ul className="checklist">
          {quest.criteria.map((x) => (
            <CheckItem key={x.id} checked={x.done} onChange={() => onToggle(x)}><RichText text={x.text} /></CheckItem>
          ))}
        </ul>
      </article>
    </>
  );
}

function CodingQuestCard({ cq, onToggle }: { cq: CodingQuest; onToggle: OnToggle }) {
  return (
    <>
      <h2>Coding quest <span className="pill pill-no-ai">no AI</span>{' '}
        <span className="muted small">{cq.estimatedMinutes != null ? `~${cq.estimatedMinutes} min · ` : ''}{cq.targetLines != null ? `~${cq.targetLines} lines · ` : ''}{cq.language}</span></h2>
      <article className="quest coding-quest">
        <header>
          <h3>{cq.title}</h3>
          <span className="tags">{cq.concepts.map((c) => <span key={c} className="tag">{c}</span>)}</span>
        </header>
        <p className="no-ai-rule">
          <strong>Write it by hand:</strong> no Claude, Copilot, ChatGPT or AI autocomplete – language docs are fine.
          The quest above uses it as <code>{cq.fileName}</code>: the AI may call and test it, but never edit it.
          If it has a bug, you fix it yourself.
        </p>
        {cq.whyLanguage && <p className="muted small"><strong>Why {cq.language}:</strong> <RichText text={cq.whyLanguage} /></p>}
        <p><RichText text={cq.problem} /></p>
        <pre className="code"><code>{cq.functionSignature}</code></pre>
        <h4>Examples</h4>
        <ul className="examples">
          {cq.examples.map((e, i) => (
            <li key={i}><code>{e.input}</code> → <code>{e.output}</code></li>
          ))}
        </ul>
        {cq.constraints.length > 0 && (
          <>
            <h4>Constraints</h4>
            <ul>{cq.constraints.map((c, i) => <li key={i}><RichText text={c} /></li>)}</ul>
          </>
        )}
        {cq.integration && <p><strong>In the quest:</strong> <RichText text={cq.integration} /></p>}
        <h4>Done when <span className="muted small">{doneCount(cq.criteria)}/{cq.criteria.length}</span></h4>
        <ul className="checklist">
          {cq.criteria.map((x) => (
            <CheckItem key={x.id} checked={x.done} onChange={() => onToggle(x)}><RichText text={x.text} /></CheckItem>
          ))}
        </ul>
      </article>
    </>
  );
}

function SkillCard({ rank, s }: { rank: number; s: PlanSkill }) {
  return (
    <article className="skill-card">
      <header>
        <span className="rank">#{rank}</span>
        <h3><Link to={`/skills/${s.skillId}`}>{s.name}</Link></h3>
      </header>
      <div className="tags">
        {s.kind && <span className="tag">{s.kind}</span>}
        {s.status && <StatusSelect id={s.skillId} status={s.status} compact />}
      </div>
      <p className="goal"><strong>Goal:</strong> <RichText text={s.weeklyGoal} /></p>
      <p className="muted small"><RichText text={s.why} /></p>
      <div className="muted small skill-stats">
        {s.companies != null && <span>{s.companies} companies</span>}
        {s.ease != null && <span>ease {s.ease}/5</span>}
        {s.aiRelevance != null && <span>AI relevance {s.aiRelevance}/3</span>}
      </div>
    </article>
  );
}

function CheckItem({ checked, onChange, children }: { checked: boolean; onChange: () => void; children: React.ReactNode }) {
  return (
    <li className={checked ? 'checked' : undefined}>
      <label>
        <input type="checkbox" checked={checked} onChange={onChange} />
        <span>{children}</span>
      </label>
    </li>
  );
}

const minutes = (list: { minutes: number }[]) => list.reduce((n, x) => n + x.minutes, 0);
const doneCount = (list: { done: boolean }[]) => list.filter((x) => x.done).length;
const compact = (n: number) => new Intl.NumberFormat('en', { notation: 'compact' }).format(n);
