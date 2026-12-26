# Repository Instructions

<!-- dev-core-codex-discovery-v1 -->

## Canonical instruction discovery

- Before changing files, discover canonical modular instructions recursively under
  `.github/instructions/**/*.instructions.md`, including shared and project-owned files.
- Read the instructions relevant to the files and scopes in your planned changes.
- Reevaluate applicable instructions when the planned file scope changes.
- Apply instructions to `src/**/*.ts` and other changed files only when their source
  metadata indicates the relevant scope.
- Do not treat this contract as native glob enforcement. Codex has no native equivalent
  of Copilot `applyTo` matching; applicability is model-driven.
- Do not eagerly concatenate every instruction file. Read only instructions relevant
  to the planned scope.
