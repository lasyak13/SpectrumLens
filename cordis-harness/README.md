# The SpectrumLens Cordis harness

This folder is a snapshot of the AI harness itself: the part generated, signed and evolved by the course's Cordis/APM service (harness `student-69e6ff0f-harness`, id `cgh_69e6ff0f-4654-44a6-bc33-35c2211576e7`).

| Folder | Contents |
|---|---|
| `current/` | The installed version (0.0.8): its instructions (`skills/main/SKILL.md`), APM manifest and lock, identity, model policy, README and smoke test |
| `history/0.0.1` … `history/0.0.8` | `SKILL.md` and `apm.yml` from every signed release, so the evolution can be compared version by version |

Comparing every file of release 0.0.1 with release 0.0.8 shows that only two files evolve: `skills/main/SKILL.md` (the harness's instructions) and `apm.yml` (the version manifest). Cordis's shared runtime (`bin/*.mjs`, `lib/*.mjs`) is identical in every release and every student's harness, so it isn't copied here. It is installed with Cordis.

**How to read the evolution:** open two versions side by side, for example `history/0.0.6/SKILL.md` and `history/0.0.8/SKILL.md`. On GitHub you can also use the History view of this folder.

**Honest notes:**
- Versions 0.0.1 to 0.0.6 were produced in November from an earlier attempt, some of whose prompts included ground-truth labels. Since 2026-12-04, SpectrumLens sends the harness only measured evidence; a test enforces this.
- Versions 0.0.7 and 0.0.8 were produced on 2026-12-04 from SpectrumLens evidence prompts.
- Every reply the harness gives is graded by SpectrumLens itself (`npm run cordis:run` / `npm run cordis:check`), never by the harness.

**Running it** requires Cordis and a course key: see "Using SpectrumLens with Cordis" in the main README. No key or credential is stored in this folder; the harness reads `CORDIS_GATEWAY_API_KEY` from the environment at run time.
