---
paths:
  - "\"src/**/*.css"
  - "src/**/*.tsx\""
---

<!-- Dev Core instruction name: CSS conventions -->
<!-- Description: Conventions for implementing and refactoring CSS. -->

# CSS Without Frameworks

- These rules apply only when a project has frontend CSS.
- For projects without a web UI, this file does not apply.
- Use plain CSS only; do not introduce CSS utility or component frameworks.
- Keep all component styles in dedicated CSS files instead of writing CSS inside TypeScript or template strings.
- Keep global custom properties in :root {} in the app-level stylesheet.
- Keep selectors simple, readable, and scoped.

## Embla integration

- When a frontend project uses `@thorbeck/embla`, treat `node_modules/@thorbeck/embla/COMPONENT_AUTHORING.md` as the component-authoring source of truth.
- Do not duplicate Embla component lifecycle, registration, or shadow-root authoring rules in local component conventions.
- Do not re-implement reset/component baseline rules already provided by Embla unless project requirements require an intentional override.
- Keep project visual language in project CSS. Use Embla-exposed custom properties and `::part(...)` hooks to style Embla components.

## Styling approach

- Put reusable global values in :root {} when they are needed across the app.
- Avoid hard-coding repeated values; prefer CSS custom properties in :root {}.
- Favor layout primitives (flex/grid) over complex positional hacks.
- Keep specificity low and avoid `!important` unless unavoidable.

## Consistency

- Preserve existing naming and structural patterns.
- Minimize global overrides.
- Ensure responsive behavior for common viewport sizes.
- Keep styles in their own files so the JavaScript stays focused on behavior and structure.
