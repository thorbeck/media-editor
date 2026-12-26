---
paths:
  - "\"src/**/*.ts"
  - "src/**/*.tsx\""
---

# TypeScript Conventions

- Prefer explicit types for public interfaces, function params, and return values.
- Avoid `any`; use `unknown` + narrowing when needed.
- Reuse domain interfaces from `src/interfaces` before creating new types.
- Keep functions small and deterministic where possible.
- Use async/await over chained promises for readability.
- Handle errors explicitly at boundaries (API/service and UI entry points).

## Naming and structure

- Use `camelCase` for variables/functions and `PascalCase` for interfaces/types/classes.
- Keep files and folders in kebab-case when aligned with existing project patterns.
- Co-locate related logic with the component or module it supports.
- For frontend components built with `@thorbeck/embla`, follow `node_modules/@thorbeck/embla/COMPONENT_AUTHORING.md` instead of defining an alternative component authoring pattern.

## API and data handling

- Validate optional API fields before use.
- Normalize external data in service layer methods.
- Return predictable shapes from services so components stay simple.

## Maintainability

- Prefer composition over deep inheritance.
- Keep side effects isolated and easy to reason about.
- Refactor for clarity when complexity increases, without broad unrelated rewrites.
