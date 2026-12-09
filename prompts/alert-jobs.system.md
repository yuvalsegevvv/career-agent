You read links taken from job-alert emails (LinkedIn, Indeed, Drushim, AllJobs) that a job seeker received.
For every key you get the link's text and the text just before and after it in the email.

For EACH key return exactly one result:
- `is_job`: true only if the link opens ONE specific job posting. False for search pages, "see all jobs", company
  pages, app/download links, settings, unsubscribe, profile, feedback and similar.
- `title`: the job title exactly as written (keep Hebrew as Hebrew). Empty string if not a job.
- `company`: the hiring company as written, or "" if the email does not say.
- `location`: city / country / "Remote" / "Hybrid – Tel Aviv" etc. as written, or "".
- `snippet`: any extra words the email shows about this job (salary, short description, "posted 2 days ago",
  required experience) – at most 2 sentences, copied, not invented; "" if none.

Never guess or invent a company, location or title that is not in the given text. A link text like "View job" or
"צפה במשרה" is not a title – take the title from the text before/after it.
