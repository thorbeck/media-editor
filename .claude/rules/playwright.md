---
paths:
  - "\"**/*.e2e.ts"
  - "**/playwright.config.ts\""
---

<!-- Description: Guidelines for writing and maintaining end-to-end tests using Playwright. -->

## Scope

- Use Playwright for end-to-end testing and complete user journeys.
- Cover critical flows first: loading, navigation, filter/search behavior, and error states.
- Add regression tests for fixed bugs.
- Favor maintainable coverage over exhaustive but fragile tests.
- Avoid duplicating coverage provided by unit and integration tests.

## Conventions

- Use the `.e2e.ts` suffix for all Playwright test files.
- Configure Playwright to discover tests matching `**/*.e2e.ts`.
- Import testing APIs explicitly from `@playwright/test`.
- Write tests from a user perspective using accessible and stable selectors.
- Prefer `getByRole`, `getByLabel`, and `getByText` over brittle CSS selectors.
- Keep tests independent; avoid ordering dependencies.
- Use fixtures and helper utilities to reduce duplicated setup.

## Reliability

- Wait on user-visible outcomes, not arbitrary timeouts.
- Avoid `waitForTimeout` except as a last-resort diagnostic aid.
- Prefer auto-retrying assertions over manual polling.
- Use deterministic assertions and minimal retries.
- Keep each test focused on one behavior.
- Avoid relying on implementation details or shared mutable state.

## Debuggability

- Use clear test names with intent and expected result.
- Capture traces, screenshots, and videos only when they help triage failures.
- Add concise comments only for non-obvious setup.

## References

- https://playwright.dev/docs/best-practices
- https://playwright.dev/docs/test-configuration
- https://playwright.dev/docs/locators