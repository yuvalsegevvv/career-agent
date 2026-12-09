Skill naming rules (shared by resume and job extraction):
- One skill = one technology, tool, method or concept a developer can learn. Use the common official name:
  "PostgreSQL" (not "Postgres", "PostgreSQL 15"), "Kubernetes" (not "K8s"), "JavaScript", "TypeScript", "React",
  "Node.js", "CI/CD", "REST APIs", "Git", "Docker", "AWS", "Unit testing".
- If a skill appears in the KNOWN SKILLS list, reuse that exact name. Only create a new name when no known skill matches.
- Do not invent skills the text does not mention. Skip pure soft skills (communication, teamwork, ownership, curiosity),
  degrees, languages spoken, and vague phrases ("strong fundamentals", "fast learner").
- Split combined items: "AWS/GCP" → "AWS" and "Google Cloud"; "React/Redux" → "React" and "Redux".
- category: language | framework | cloud_devops | database | tool | practice | ai_workflow | domain | concept
  (practice = testing, code review, CI/CD, agile…; concept = distributed systems, OOP, data structures…;
   domain = fintech, cybersecurity, payments…; ai_workflow = working WITH AI: LLM APIs, prompt engineering,
   agentic coding tools, RAG, LLM evals, MCP, vector databases, AI code review).
- ai_workflow_relevance (0–3): how much the skill helps an AI-assisted coding workflow.
  3 = core AI-assisted development (agentic coding tools like Claude Code / Copilot / Cursor, prompt & spec writing,
      LLM evals, MCP / tool integration, RAG, reviewing AI-generated code, LLM APIs).
  2 = closely supports it (Python for AI, vector databases, embeddings, ML basics, automated testing of AI output).
  1 = generally useful alongside AI tools (testing, CI/CD, code review, Git, cloud, API design).
  0 = mainly manual-coding specifics (a specific language, framework or database by itself).
