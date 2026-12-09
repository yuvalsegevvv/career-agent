import { mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import multipart from '@fastify/multipart';
import type { FastifyInstance } from 'fastify';
import type { ResumeInfo, ResumeSkill, UploadResult } from '../../shared/types.js';
import { query } from './db.js';
import { HttpError } from './plans.js';
import { startAiChain } from './run.js';

/** Folder the resume workflow reads (`/files/*.pdf` in n8n). Same host folder is mounted at /files in the web container. */
export const FILES_DIR = process.env.FILES_DIR ?? path.resolve(process.cwd(), '../files');
const ARCHIVE = 'archive';
const MAX_BYTES = 5 * 1024 * 1024;

/** Pure: a safe file name for the uploaded PDF (no folders, no odd characters, always ends in .pdf). */
export function safePdfName(raw: string): string {
  const base = path.basename(raw.replace(/\\/g, '/')).replace(/\.pdf$/i, '');
  const clean = base.normalize('NFKC').replace(/[^\p{L}\p{N} ._()-]+/gu, '_').replace(/\s+/g, ' ').replace(/^[ ._-]+|[ ._-]+$/g, '').slice(0, 100);
  return (clean || 'resume') + '.pdf';
}

export const isPdf = (buf: Buffer) => buf.subarray(0, 5).toString('latin1') === '%PDF-';

async function topLevelPdfs() {
  const names = (await readdir(FILES_DIR, { withFileTypes: true }).catch(() => []))
    .filter((d) => d.isFile() && /\.pdf$/i.test(d.name)).map((d) => d.name);
  return Promise.all(names.map(async (name) => ({ name, st: await stat(path.join(FILES_DIR, name)) })));
}

async function getResume(): Promise<ResumeInfo> {
  const [cur] = await query<{ id: number; fileName: string; updatedAt: string; profile: NonNullable<ResumeInfo['current']>['profile'] }>(
    `SELECT id, file_name AS "fileName", updated_at AS "updatedAt", profile FROM current_resume`);
  const skills = cur ? await query<ResumeSkill>(`
      SELECT s.id, s.name, s.category, rs.level, rs.evidence, s.status
      FROM resume_skills rs JOIN skills s ON s.id = rs.skill_id
      WHERE rs.resume_id = $1
      ORDER BY array_position(ARRAY['strong','working','basic'], rs.level), lower(s.name)`, [cur.id]) : [];
  const files = (await topLevelPdfs())
    .map(({ name, st }) => ({ name, size: st.size, modifiedAt: st.mtime.toISOString(), processed: !!cur && name === cur.fileName }))
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  return { current: cur ? { ...cur, skills } : null, files };
}

export async function resumeRoutes(app: FastifyInstance) {
  await app.register(multipart, { limits: { fileSize: MAX_BYTES, files: 1, fields: 0 } });

  app.get('/api/resume', getResume);

  app.post('/api/resume', async (req, reply): Promise<UploadResult> => {
    const part = await req.file();
    if (!part) throw new HttpError(400, 'No file sent.');
    const buf = await part.toBuffer().catch((e: { statusCode?: number }) => {
      throw e.statusCode === 413 ? new HttpError(413, 'The file is larger than 5 MB.') : e;
    });
    if (!/\.pdf$/i.test(part.filename) || !isPdf(buf)) throw new HttpError(400, 'Only PDF files can be uploaded.');

    const fileName = safePdfName(part.filename);
    await mkdir(path.join(FILES_DIR, ARCHIVE), { recursive: true });
    const tmp = path.join(FILES_DIR, ARCHIVE, `.upload-${Date.now()}.tmp`);
    await writeFile(tmp, buf);

    // Keep exactly one PDF at the top level: the resume workflow reads /files/*.pdf.
    const archived: string[] = [];
    const stamp = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'medium' })
      .format(new Date()).replace(/[: ]/g, '-');                         // 2026-12-06-12-19-24 (Israel time)
    try {
      for (const { name } of await topLevelPdfs()) {
        const dest = `${stamp} ${name}`;
        await rename(path.join(FILES_DIR, name), path.join(FILES_DIR, ARCHIVE, dest));
        archived.push(`${ARCHIVE}/${dest}`);
      }
      await rename(tmp, path.join(FILES_DIR, fileName));
    } catch (e) {
      await unlink(tmp).catch(() => {});
      throw e;
    }

    // The AI steps: read the resume, then re-rate every skill's ease against it (plus any other waiting work).
    const chain = await startAiChain();
    const triggered = chain.started;
    const message = triggered
      ? 'Uploaded. Reading the resume now, then every skill is re-rated against it – a few minutes.'
      : `Uploaded. It will be read at the next pipeline run (Sun–Thu 10:30 / 16:00)${chain.reason ? ` – ${chain.reason}` : ''}, or press “Run AI steps now” on the Status page.`;
    reply.code(201);
    return { fileName, archived, triggered, message };
  });
}
