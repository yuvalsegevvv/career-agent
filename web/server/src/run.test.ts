import { describe, expect, it } from 'vitest';
import { israelClock, runBlockedReason } from './run.js';


const idle = { self: false, chain: false, other: false, pipeline: false };
// Israel time (UTC+2 in December): 2026-12-06 is a Sunday, 2026-12-11 a Friday.
const at = (day: string, hhmm: string) => new Date(`2026-12-${day}T${hhmm}:00+02:00`);

describe('israelClock', () => {
  it('gives the Israel weekday and minute of day', () => {
    expect(israelClock(at('06', '10:30'))).toEqual({ dow: 0, min: 630 });
    expect(israelClock(new Date('2026-12-11T22:30:00Z'))).toEqual({ dow: 6, min: 30 });   // Sat 00:30 in Israel
  });
});

describe('runBlockedReason', () => {
  it('needs waiting work for backlog tasks', () => {
    expect(runBlockedReason('job_screening', at('06', '12:00'), 0, idle)).toMatch(/nothing is waiting/);
    expect(runBlockedReason('job_screening', at('06', '12:00'), null, idle)).toMatch(/nothing is waiting/);
    expect(runBlockedReason('job_screening', at('06', '12:00'), 3, idle)).toBeNull();
  });
  it('always allows the resume check, the AI steps and plan regeneration', () => {
    for (const t of ['resume_skills', 'ai_chain', 'weekly_plan'] as const) expect(runBlockedReason(t, at('06', '12:00'), 0, idle)).toBeNull();
  });
  it('refuses around the scheduled pipeline (Sun–Thu 10:30 and 16:00)', () => {
    expect(runBlockedReason('ai_chain', at('06', '10:28'), null, idle)).toMatch(/10:30/);
    expect(runBlockedReason('ai_chain', at('06', '10:45'), null, idle)).toMatch(/10:30/);
    expect(runBlockedReason('ai_chain', at('06', '10:46'), null, idle)).toBeNull();
    expect(runBlockedReason('ai_chain', at('06', '10:27'), null, idle)).toBeNull();
    expect(runBlockedReason('job_screening', at('10', '16:05'), 3, idle)).toMatch(/16:00/);   // Thursday
    expect(runBlockedReason('job_screening', at('11', '16:05'), 3, idle)).toBeNull();         // Friday: no pipeline
  });
  it('refuses the plan around Friday 08:00 only', () => {
    expect(runBlockedReason('weekly_plan', at('11', '08:02'), null, idle)).toMatch(/08:00/);
    expect(runBlockedReason('job_screening', at('11', '08:02'), 3, idle)).toBeNull();
  });
  it('refuses while something is running', () => {
    expect(runBlockedReason('job_screening', at('06', '12:00'), 3, { ...idle, self: true })).toMatch(/already running/);
    expect(runBlockedReason('job_screening', at('06', '12:00'), 3, { ...idle, pipeline: true })).toMatch(/AI steps are running/);
    expect(runBlockedReason('job_screening', at('06', '12:00'), 3, { ...idle, chain: true })).toMatch(/AI steps are running/);
    expect(runBlockedReason('ai_chain', at('06', '12:00'), null, { ...idle, other: true })).toMatch(/another AI step/);
    expect(runBlockedReason('job_screening', at('06', '12:00'), 3, { ...idle, other: true })).toBeNull();
  });
});

import { isPdf, safePdfName } from './resume.js';
describe('resume upload helpers', () => {
  it('cleans file names', () => {
    expect(safePdfName('Resume - Jane Doe.pdf')).toBe('Resume - Jane Doe.pdf');
    expect(safePdfName('..\..\etc/passwd.PDF')).toBe('passwd.pdf');
    expect(safePdfName('קורות חיים.pdf')).toBe('קורות חיים.pdf');
    expect(safePdfName('a<b>|c?.pdf')).toBe('a_b_c.pdf');
    expect(safePdfName('...pdf')).toBe('resume.pdf');
  });
  it('checks the PDF header', () => {
    expect(isPdf(Buffer.from('%PDF-1.7 ...'))).toBe(true);
    expect(isPdf(Buffer.from('<html>'))).toBe(false);
  });
});
