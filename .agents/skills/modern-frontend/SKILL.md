---
name: modern-frontend
description: Implement browser-facing HTML, CSS, JavaScript, TypeScript, TSX, Web Components and accessibility work using project rules, Embla conventions when applicable, and pinned Modern Web Guidance. Use for frontend implementation, modernization and browser compatibility tasks. Do not use for backend-only or pure TypeScript or testing tasks.
---

# Modern Frontend Guidance

Use this skill for browser-facing implementation and modernization tasks.
Do not load or apply it to routine CSS edits, existing components, ordinary
TypeScript, backend-only work, pure TypeScript logic or testing-only work.

Load it for unfamiliar APIs, native dialogs or popovers, new form controls,
accessibility or performance problems, or replacement of a dependency with a
native capability.

## 1. Identify the scope

- Identify the target browsers, project browser support and existing architecture.
- Read applicable project instructions and the existing code before proposing changes.
- Apply these project sources:
  - [Modern Web Guidance policy](../../../.github/instructions/modern-web-guidance.instructions.md)
  - [Web standards](../../../.github/instructions/web-standards.instructions.md)
  - [CSS conventions](../../../.github/instructions/css.instructions.md)
  - [TypeScript conventions](../../../.github/instructions/typescript.instructions.md)
- Use project requirements and browser support before general guidance.

## 2. Resolve Embla authority

First detect whether the task uses `../../../.github/skills/modern-frontend/@thorbeck/embla` or develops the Embla repository.

- For an Embla consumer: locate `../../../.github/skills/modern-frontend/node_modules/@thorbeck/embla/COMPONENT_AUTHORING.md`
  in a hoisted or nested `node_modules` layout. Read that versioned contract.
- For Embla source development: read the repository's local `COMPONENT_AUTHORING.md`.
  Do not use an installed copy of Embla.
- When Embla does not apply: do not add Embla lifecycle or component rules.

Embla controls its own component APIs and conventions. MWG provides implementation
guidance only. Surface conflicts that affect accessibility, correctness or compatibility.

## 3. Resolve pinned local MWG

MWG is a consulted source, not a competing instruction set or agent skill.
Do not activate the upstream MWG skill or copy guide text into AI Core instructions.

- Require the exact local npm package `modern-web-guidance@1.0.5`.
- Require index `2026_12_03-43a3eefc`.
- Require Node.js 22 or later.
- Resolve `../../../.github/skills/modern-frontend/node_modules/.bin/modern-web-guidance`; do not use a global executable.
- Verify the package and index with `npx dev-core-mwg`.
- Verify the executable version directly:

  ```sh
  npx --no-install modern-web-guidance --version
  ```

- If the CLI is missing, unsupported or returns a different version, report
  the package and Node requirements. Do not run `npx`, `@latest`, `install`,
  `update`, a network fallback or automatic package installation.

## 4. Retrieve only relevant guidance

Start from the existing code and task, then run a focused search.
Use short English queries that describe the implementation need.

```sh
npx --no-install modern-web-guidance search "<focused query>" --skill-version 2026_12_03-43a3eefc
npx --no-install modern-web-guidance retrieve "<id-1>,<id-2>"
```

Prefer `search` for a new task. Use `list` only to narrow an unknown category.
Use `retrieve` only for relevant IDs from the search or list result.
Do not retrieve the entire guide corpus or repeatedly retrieve the same guide.

Respect the MWG policy precedence:

1. Explicit project requirements and browser support.
2. Applicable AI Core instructions.
3. The Embla component contract when relevant.
4. Pinned MWG guidance.

Classify the result before implementation:

- **Adopt:** Use a native solution that matches the target browsers.
- **Adapt:** Apply the intent with project-specific APIs or architecture.
- **Evaluate:** Check browser support, SSR, existing architecture or Embla conventions.
- **Exclude:** Leave guidance out when it conflicts with a higher-priority rule or adds unnecessary dependencies.

Flag substantive accessibility, correctness or compatibility conflicts.
Do not silently replace a project, AI Core or Embla rule with MWG.

## 5. Implement and verify

- Preserve semantic HTML, accessible names, keyboard operation and visible focus.
- Use plain CSS. Check project browser support before using modern CSS features.
- Preserve TypeScript, Vitest and Playwright conventions.
- Use native browser APIs by default. Do not add dependencies or fallbacks that
  contradict Baseline or project requirements.
- Implement only the focused change.
- Run the smallest relevant test or build.
- State when browser support or upstream guidance could not be verified.

## Representative behavior

| Scenario | Expected behavior |
|---|---|
| New confirmation dialog | Load the skill, identify the browser targets, search for confirmation dialogs and retrieve only dialog and accessibility guides. |
| Responsive CSS | Use CSS conventions and project targets first. Load MWG only for an unfamiliar or compatibility-sensitive capability. |
| Interactive form control | Load the skill, search the specific control and retrieve focused form and accessibility guides. |
| Embla component repository develops a component | Resolve the local Embla `COMPONENT_AUTHORING.md`, not `../../../.github/skills/modern-frontend/node_modules/@thorbeck/embla/COMPONENT_AUTHORING.md`. Apply MWG for implementation details only. |
| Embla consumer updates a component | Resolve the installed Embla contract and keep it above MWG. Preserve public APIs, lifecycle and rendering conventions. |
| Backend service or pure TypeScript utility | Remain outside this skill. Use TypeScript and testing instructions only. Do not retrieve browser guidance. |
| Unsupported API | Check actual browser targets and MWG guidance. Prefer a platform alternative or graceful degradation. Do not add a broad fallback or dependency. |
| Small CSS bug | Fix within existing CSS conventions. Do not load MWG unless the bug requires unfamiliar browser behavior or compatibility analysis. |
| MWG CLI is missing or Node is below 22 | Stop upstream retrieval. Report the missing or unsupported local CLI. Do not install packages or fetch another version. |
