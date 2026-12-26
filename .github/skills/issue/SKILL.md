---
name: issue
description: Investigate, plan when necessary, implement and verify a GitHub issue.
argument-hint: "[issue number or GitHub issue URL]"
disable-model-invocation: true
---

# Implement GitHub Issue

## Investigate

- Retrieve the specified GitHub issue with the GitHub MCP server.
- Interpret the argument as an issue number or GitHub issue URL.
- If no repository is specified, use the current workspace repository.
- Read the issue description, relevant comments, referenced issues and dependencies.
- If no GitHub issue retrieval tool is available, stop and report the limitation. Do not substitute a web search or invent issue details.
- Analyze the current codebase and repository instructions.
- Identify discrepancies between the specification and existing implementation.

## Assess and prepare

- Follow any investigation and planning requirements specified in the issue.
- Assess whether additional investigation or implementation planning is necessary based on the current codebase.
- Keep planning proportionate to the complexity, uncertainty, architectural impact and regression risk.
- Make implementation decisions independently within the issue's requirements and constraints.
- Resolve uncertainties through investigation before making assumptions.
- Request clarification only when unresolved decisions materially affect architecture, scope or expected behavior.
- Proceed autonomously without requesting plan approval.

## Implement

- Implement the issue according to its requirements, constraints and acceptance criteria.
- Follow repository instructions and established architectural conventions.
- Favor simple, maintainable solutions over unnecessary complexity.
- Avoid unrelated changes and scope expansion.
- Reassess the approach if implementation reveals new constraints or discoveries.
- Do not modify the GitHub issue.

## Verify

- Add or update relevant tests.
- Run applicable tests, type checks, linting and build checks.
- Investigate and resolve failures introduced by the changes.
- Verify the implementation against all acceptance criteria.
- Do not consider the task complete until all requirements are satisfied or remaining blockers are identified.

## Report

- Summarize the implemented changes.
- Report verification results.
- Disclose significant decisions, assumptions and deviations.
- Identify any remaining limitations or unresolved issues.