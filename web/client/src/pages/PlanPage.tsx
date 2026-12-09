import { Link, useParams } from 'react-router';
import { PlanView } from '../components/PlanView';
import { usePlan } from '../plans';

/** One plan from the history (/history/:id). */
export function PlanPage() {
  const id = Number(useParams().id);
  const { data, error, isLoading } = usePlan(id);
  return (
    <section>
      <p className="small"><Link to="/history">← History</Link></p>
      <h1>Weekly plan</h1>
      {isLoading && <p className="muted">Loading…</p>}
      {error && <div className="banner banner-error">Could not load the plan: {error.message}</div>}
      {data && <PlanView plan={data} />}
    </section>
  );
}
