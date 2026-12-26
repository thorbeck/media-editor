---
paths:
  - "\"src/**/*.html"
  - "src/**/*.css"
  - "src/**/*.js"
  - "src/**/*.jsx"
  - "src/**/*.tsx"
  - "src/**/*.vue"
  - "src/**/*.svelte\""
---

# Modern Web Guidance Policy

Use the `modern-frontend` skill only for substantive browser-facing work:
unfamiliar APIs, native dialogs or form controls, accessibility or performance
problems, or dependency replacement with a native capability.

Do not load MWG for routine CSS edits, existing components, ordinary
TypeScript, backend code, tooling or testing-only work.

## Authority

Apply rules in this order:

1. Explicit project requirements and browser targets.
2. Applicable AI Core instructions.
3. The Embla component contract, when Embla applies.
4. Pinned Modern Web Guidance.

For Embla consumers, use the versioned contract in
`node_modules/@thorbeck/embla/COMPONENT_AUTHORING.md`.
For Embla source development, use the repository-local
`COMPONENT_AUTHORING.md`. Do not add Embla rules to projects that do not use
`@thorbeck/embla`.

## Browser support

- Established/Baseline Widely Available features are freely usable when appropriate.
- Newly Available features are usable when the actual project targets allow them.
- Limited or experimental features require deliberate evaluation.
- Avoid deprecated features.
- Prefer graceful degradation or a simple platform alternative to heavy
  polyfills. Justify dependencies and document explicit project overrides.
- Do not maintain a static feature allowlist or add fallbacks for untargeted
  browsers.

MWG `1.0.5` and index `2026_12_03-43a3eefc` inform implementation only.
Use focused searches. Retrieve no guide corpus. MWG requires Node.js 22;
Dev Core requires Node.js 26.13.1 or later. Missing or incompatible tooling is
non-blocking.
