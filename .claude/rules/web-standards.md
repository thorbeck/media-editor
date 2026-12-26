---
paths:
  - "\"src/**/*.tsx"
  - "src/**/*.ts"
  - "src/**/*.html\""
---

# Web Standards First

- These rules apply only when a project has frontend or browser-facing code.
- For projects without a web UI, this file does not apply.
- Prefer platform APIs and standards-based patterns over framework-specific abstractions.
- Build with semantic HTML and progressive enhancement.
- Use native browser capabilities when they satisfy requirements.
- Keep markup meaningful and accessible by default.

## Embla component authority

- When a frontend project uses `@thorbeck/embla`, follow `node_modules/@thorbeck/embla/COMPONENT_AUTHORING.md` for component lifecycle, registration, attribute, and rendering conventions.
- Do not introduce an alternative component base class, lifecycle, registration method, attribute convention, or rendering pattern for Embla-based components.

## Accessibility

- Use correct landmark and heading structure.
- Ensure interactive elements are keyboard operable.
- Provide accessible names for controls and icons.
- Reflect dynamic UI state through appropriate ARIA attributes.

## Performance and resilience

- Avoid unnecessary JavaScript and runtime complexity.
- Keep component render logic straightforward.
- Handle loading, empty, and error states explicitly.
- Design for graceful behavior when network calls fail.
