// Types shared by the API server and the React client.

export type RunStatus = 'started' | 'success' | 'failed';

/** One automated task (n8n workflow) and what it last did. */
export interface TaskStatus {
  task: string;
  label: string;
  schedule: string;
  usesAi: boolean;
  pending: number | null;          // AI backlog items waiting (null = task has no backlog)
  lastStatus: RunStatus | null;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  lastItems: number | null;
  limitHit: boolean;               // latest run failed because the Claude usage limit was reached
  triggeredAt: string | null;      // "run now" pressed on the website and that run has not finished yet
  runTask: RunnableTask | null;      // what "Run now" starts for this row
  runNow: { allowed: boolean; reason: string | null } | null;   // null = task cannot be run from the website
}

export interface StatusResponse {
  now: string;
  tasks: TaskStatus[];
  usageLimit: { hit: boolean; since: string | null; waiting: number };
  counts: { jobs: number; relevantJobs: number; skills: number; skillsLearning: number };
  resume: { fileName: string; updatedAt: string } | null;
  plan: { weekStart: string; due: boolean; done: boolean; latestWeekStart: string | null };
}

// ---------- weekly plans ----------
export type SkillKind = 'learn' | 'improve' | 'practice';
export type SkillStatus = 'up_to_learn' | 'learning' | 'done_learning' | 'postponed' | 'rejected' | 'already_known';

export interface PlanSkill {
  skillId: number;
  name: string;
  why: string;
  weeklyGoal: string;
  kind: SkillKind | null;
  status: SkillStatus | null;      // current status in the knowledge base
  companies: number | null;        // companies asking for it (all developer jobs)
  ease: number | null;             // 1–5 for this user
  aiRelevance: number | null;      // 0–3
}

/** A tickable entry of a plan (row of plan_items): quest step, acceptance criterion. */
export interface PlanCheckItem {
  id: number;                      // plan_items.id – what a tick is saved against
  text: string;
  done: boolean;
}

/** The big weekly project, done WITH AI tools. */
export interface Quest {
  title: string;
  summary: string;
  deliverable: string;
  aiWorkflowAngle: string | null;
  estimatedHours: number | null;
  skillIds: number[];
  steps: PlanCheckItem[];
  criteria: PlanCheckItem[];       // acceptance criteria
}

/** Short algorithm exercise written by hand, without AI tools; the big quest uses it as a module the AI may not edit. */
export interface CodingQuest {
  title: string;
  language: string;
  whyLanguage: string | null;
  problem: string;
  functionSignature: string;
  fileName: string;
  targetLines: number | null;
  estimatedMinutes: number | null;
  integration: string | null;
  examples: { input: string; output: string }[];
  constraints: string[];
  concepts: string[];
  criteria: PlanCheckItem[];       // acceptance criteria (tickable)
}

export interface ReadingItem {
  id: number;                      // plan_items.id
  done: boolean;
  title: string;
  url: string;
  skillId: number | null;
  skillName: string | null;
  why: string;
  minutes: number;
  urlOk: boolean | null;           // null = not checked
  urlStatus: string | null;
  type: 'text' | 'video';          // video = found on YouTube by the plan's search query
  video?: { channel: string; videoId: string; views: number | null; published: string | null };
}

export interface PlanDetail {
  id: number;
  weekStart: string;               // Sunday, YYYY-MM-DD
  createdAt: string;
  model: string | null;
  topSkills: PlanSkill[];
  quest: Quest | null;
  codingQuest: CodingQuest | null; // null for plans made before 2026-12-07
  reading: ReadingItem[];          // readings and videos, in plan order
  completion: { done: number; total: number };
}

export interface CurrentPlanResponse {
  currentWeekStart: string;        // the week a plan is due for now
  plan: PlanDetail | null;         // this week's plan, or the latest older one while it is pending
  isCurrent: boolean;
}

export interface PlanSummary {
  id: number;
  weekStart: string;
  createdAt: string;
  questTitle: string;
  skills: string[];
  done: number;
  total: number;
}

// ---------- skills ----------
export const SKILL_STATUSES: SkillStatus[] = ['up_to_learn', 'learning', 'done_learning', 'postponed', 'rejected', 'already_known'];
export type ResumeLevel = 'strong' | 'working' | 'basic';
export type PracticeKind = 'practice' | 'improve';
export type PracticeStatus = 'open' | 'in_progress' | 'done' | 'dismissed';
export const PRACTICE_STATUSES: PracticeStatus[] = ['open', 'in_progress', 'done', 'dismissed'];

export interface SkillRow {
  id: number;
  name: string;
  category: string | null;
  status: SkillStatus;
  statusUpdatedAt: string;
  aiRelevance: number | null;
  companiesAll: number;
  companiesRelevant: number;
  jobsAll: number;
  jobsRequired: number;
  resumeLevel: ResumeLevel | null;
  ease: number | null;
  easeNote: string | null;
  kind: SkillKind | null;          // set only for ranked candidates
  score: number | null;
  rank: number | null;             // 1 = top of skill_priorities
  recentlyPlanned: boolean | null;
  practiceId: number | null;       // active practice item (open / in_progress)
  practiceKind: PracticeKind | null;
  practiceStatus: PracticeStatus | null;
  notes: string | null;            // your own notes (the skill's "page", like in Notion)
  notesUpdatedAt: string | null;
}

export interface SkillJob {
  id: number;
  company: string;
  title: string;
  location: string | null;
  importance: 'required' | 'nice_to_have';
  relevant: boolean | null;
  url: string | null;
  postedAt: string | null;
}

export interface SkillDetail extends SkillRow {
  resumeEvidence: string | null;
  jobs: SkillJob[];
  events: { fromStatus: SkillStatus | null; toStatus: SkillStatus; at: string; source: string | null }[];
  plans: { planId: number; weekStart: string; rank: number; kind: SkillKind }[];
  practiceItems: PracticeItem[];
}

export interface PracticeItem {
  id: number;
  skillId: number;
  skillName: string;
  kind: PracticeKind;
  status: PracticeStatus;
  resumeLevel: ResumeLevel | null;
  evidence: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PracticeSuggestion {
  skillId: number;
  name: string;
  kind: PracticeKind;
  score: number;
  resumeLevel: ResumeLevel | null;
  companiesAll: number;
  easeNote: string | null;
}

export interface PracticeResponse { items: PracticeItem[]; suggestions: PracticeSuggestion[] }

// ---------- jobs ----------
export interface JobScreening {
  relevant: boolean;
  roleType: string | null;
  seniority: string | null;
  minYears: number | null;
  locationOk: boolean | null;
  reason: string | null;
  screenedAt: string;
}

export interface JobRow {
  id: number;
  company: string | null;
  title: string;
  location: string | null;
  isRemote: boolean | null;
  source: string;
  sourceName: string | null;
  url: string | null;
  applyUrl: string | null;
  postedAt: string | null;
  fetchedAt: string;
  manual: boolean;                  // added by hand on the website
  fromAlert: boolean;               // found in a LinkedIn / Indeed / Drushim / AllJobs job-alert email (no full text unless pasted)
  skillsDone: boolean;              // skills extracted (processed_at set)
  screening: JobScreening | null;   // null = waiting for AI screening
  topSkills: string[];              // required first
}

export interface JobSkill {
  id: number;
  name: string;
  importance: 'required' | 'nice_to_have';
  status: SkillStatus;
  resumeLevel: ResumeLevel | null;
}

export interface JobDetail extends JobRow {
  description: string | null;
  skills: JobSkill[];
}

export interface AddJobRequest {
  url?: string;
  company?: string;
  title?: string;
  location?: string;
  text?: string;
}

export interface AddJobResult {
  status: 'added' | 'exists' | 'updated';   // updated = pasted text filled in a job from a job-alert email
  jobId: number;
  via: 'ats' | 'text';
  note?: string;
  aiStarted?: boolean;             // the AI steps (screening, skills) were started right away
}

// ---------- run now / resume ----------
/** ai_chain = the Career pipeline's AI steps without the job scan (resume → screening → job skills → ease → plan if due). */
export type RunnableTask = 'ai_chain' | 'alert_jobs' | 'job_screening' | 'resume_skills' | 'job_skills' | 'skill_ease' | 'weekly_plan';
export const RUNNABLE_TASKS: RunnableTask[] = ['ai_chain', 'alert_jobs', 'job_screening', 'resume_skills', 'job_skills', 'skill_ease', 'weekly_plan'];
export interface RunResult { task: RunnableTask; triggeredAt: string }

export interface ResumeSkill { id: number; name: string; category: string | null; level: ResumeLevel; evidence: string | null; status: SkillStatus }
export interface ResumeInfo {
  current: {
    id: number;
    fileName: string;
    updatedAt: string;
    profile: { years_professional_experience?: number; current_or_last_role?: string; education?: string; summary?: string } | null;
    skills: ResumeSkill[];
  } | null;
  files: { name: string; size: number; modifiedAt: string; processed: boolean }[];
}
export interface UploadResult { fileName: string; archived: string[]; triggered: boolean; message: string }

// ---------- learning log (only items marked done) ----------
export type LearnedKind = 'reading' | 'video' | 'quest' | 'coding' | 'practice';
export interface LearnedItem {
  id: number;
  kind: LearnedKind;
  title: string;
  url: string | null;
  skillId: number | null;
  skillName: string | null;
  planId: number | null;
  weekStart: string | null;
  doneAt: string;
}
