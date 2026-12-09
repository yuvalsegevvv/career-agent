import type { PracticeStatus, ResumeLevel, SkillKind, SkillStatus } from '../../shared/types';

export const STATUS_LABEL: Record<SkillStatus, string> = {
  up_to_learn: 'up to learn', learning: 'learning', done_learning: 'done learning',
  postponed: 'postponed', rejected: 'rejected', already_known: 'already known',
};

export const STATUS_HELP: Record<SkillStatus, string> = {
  up_to_learn: 'new skill, can be picked for a weekly plan',
  learning: 'you are learning it now (stays eligible for plans)',
  done_learning: 'learned – no longer ranked',
  postponed: 'not now – not ranked until you change it back',
  rejected: 'not interested – never ranked',
  already_known: 'you know it (resume skills start here)',
};

export const KIND_LABEL: Record<SkillKind, string> = { learn: 'learn', improve: 'improve', practice: 'practice' };
export const KIND_HELP: Record<SkillKind, string> = {
  learn: 'not on your resume',
  improve: 'on your resume at a basic level',
  practice: 'on your resume at a working level',
};

export const PRACTICE_LABEL: Record<PracticeStatus, string> = {
  open: 'open', in_progress: 'in progress', done: 'done', dismissed: 'dismissed',
};

export const LEVEL_LABEL: Record<ResumeLevel, string> = { strong: 'strong', working: 'working', basic: 'basic' };

export const CATEGORY_LABEL: Record<string, string> = {
  language: 'Language', framework: 'Framework', cloud_devops: 'Cloud / DevOps', database: 'Database', tool: 'Tool',
  practice: 'Practice', ai_workflow: 'AI workflow', domain: 'Domain', concept: 'Concept',
};
