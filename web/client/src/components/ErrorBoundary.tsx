import { Component, type ReactNode } from 'react';

/** Catches a crash while drawing a page, so the rest of the site (the menu) keeps working. Reset by changing `key`. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <section>
        <h1>Something went wrong</h1>
        <div className="banner banner-error">This page crashed: {this.state.error.message}</div>
        <p className="actions">
          <button onClick={() => location.reload()}>Reload the page</button>
          <span className="muted small">If it keeps happening, the details are in the browser console (F12).</span>
        </p>
      </section>
    );
  }
}
