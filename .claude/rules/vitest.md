---
paths:
  - "\"**/*.test.ts"
  - "**/*.spec.ts"
  - "**/vitest.config.ts\""
---

<!-- Description: Guidelines for writing and maintaining tests using Vitest. -->

## Scope

- Use Vitest for unit, integration, and component testing.
- Use Playwright for end-to-end testing and complete user journeys.
- Avoid duplicating equivalent tests across testing tools.

## Conventions

- Import testing APIs explicitly from `vitest`.
- Use `test` for individual test cases.
- Use `describe` to group logically related tests.
- Use `test.each` for parameterized test cases.
- Use descriptive test names that communicate expected behavior.
- Colocate tests with their corresponding source files unless project conventions dictate otherwise.

## Execution environment

- Use the Node.js environment for runtime-independent logic and server-side code.
- Use Browser Mode for code that depends on native browser APIs.
- Prefer real browser implementations over simulated DOM environments.
- Use native web APIs when testing web components and DOM behavior.

## Mocking

- Prefer real implementations over mocks.
- Mock external dependencies and system boundaries when necessary.
- Use `vi.spyOn` when observing existing behavior.
- Restore mocks, timers, and modified global state after use.
- Avoid mocking the implementation under test.

## Assertions

- Prefer specific assertions over generic truthiness checks.
- Use asynchronous assertions when behavior is asynchronous.
- Await asynchronous operations and assertions.
- Avoid arbitrary delays and timing-dependent assertions.
- Use snapshots only when they provide meaningful regression protection.

## Configuration

- Reuse existing Vite configuration where appropriate.
- Separate Node.js and browser-based tests using test projects when necessary.
- Preserve test isolation.
- Avoid introducing additional testing dependencies when Vitest provides equivalent functionality.

## References

- https://vitest.dev/guide/
- https://vitest.dev/guide/browser/
- https://vitest.dev/api/