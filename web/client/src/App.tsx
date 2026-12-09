import { useEffect } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router';
import { ErrorBoundary } from './components/ErrorBoundary';
import { StatusPage } from './pages/StatusPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ResumePage } from './pages/ResumePage';
import { ThisWeekPage } from './pages/ThisWeekPage';
import { HistoryPage } from './pages/HistoryPage';
import { PlanPage } from './pages/PlanPage';
import { SkillsPage } from './pages/SkillsPage';
import { SkillPage } from './pages/SkillPage';
import { PracticePage } from './pages/PracticePage';
import { JobsPage } from './pages/JobsPage';
import { JobPage } from './pages/JobPage';
import { AddJobPage } from './pages/AddJobPage';

const NAV = [
  { to: '/', label: 'This week', end: true },
  { to: '/skills', label: 'Skills' },
  { to: '/practice', label: 'Practice' },
  { to: '/jobs', label: 'Jobs' },
  { to: '/resume', label: 'Resume' },
  { to: '/history', label: 'History' },
  { to: '/status', label: 'Status' },
];

/** Browser tab title from the menu section the page belongs to. */
function pageTitle(path: string): string {
  if (path === '/jobs/new') return 'Add a job';
  const n = NAV.find((x) => (x.end ? path === x.to : path === x.to || path.startsWith(x.to + '/')));
  return n ? n.label : 'Not found';
}

export function App() {
  const { pathname } = useLocation();
  useEffect(() => { document.title = `${pageTitle(pathname)} · Career Agent`; }, [pathname]);
  return (
    <div className="layout">
      <header className="topbar">
        <span className="brand">Career Agent</span>
        <nav>
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : undefined)}>
              {n.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main>
        <ErrorBoundary key={pathname}>
          <Routes>
            <Route path="/" element={<ThisWeekPage />} />
            <Route path="/skills" element={<SkillsPage />} />
            <Route path="/skills/:id" element={<SkillPage />} />
            <Route path="/practice" element={<PracticePage />} />
            <Route path="/jobs" element={<JobsPage />} />
            <Route path="/jobs/new" element={<AddJobPage />} />
            <Route path="/jobs/:id" element={<JobPage />} />
            <Route path="/resume" element={<ResumePage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/history/:id" element={<PlanPage />} />
            <Route path="/status" element={<StatusPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </ErrorBoundary>
      </main>
    </div>
  );
}
