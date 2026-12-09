import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <section>
      <h1>Page not found</h1>
      <p className="muted">There is no page at this address. Go to <Link to="/">This week</Link> or <Link to="/status">Status</Link>.</p>
    </section>
  );
}
