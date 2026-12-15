---
title: BLOCKERS
created: 2026-12-15
updated: 2026-12-15
tags: [blockers, management]
status: active
---

# BLOCKERS

### Scoring the clash checker needs a Claude sign-in

> [!warning] Holds up Phase 0
> TSK-73754A, TSK-8D87FC, TSK-2D03F5, in [Clash Judgement Spike](../.idea/epics/Clash%20Judgement%20Spike.md).

- **Since:** 2026-12-15
- **Reference:** `ATT-4ED64C`
- **Next action:** The owner signs in on their own computer or sets `ANTHROPIC_API_KEY` there, and agrees to the cost, about $12 in all. Nothing is pasted in chat or saved in the project. Then the three models are scored and the choice is written into ADR-0002.

### Nothing is online yet, so GitHub has not run the checks

> [!warning] Holds up Phase 0
> TSK-1F1F76, in [Walking Skeleton](../.idea/epics/Walking%20Skeleton.md).

- **Since:** 2026-12-15
- **Reference:** `ATT-CAF482`
- **Next action:** The owner says yes to a GitHub repository, and whether it is private. The checks are written in `.github/workflows/app.yml` and pass on this computer, but have never run on Linux. Netlify and Supabase follow with `/ship`.
