JIRA_TICKET = {
    "name": "Jira ticket",
    "description": "Subtask type, goal, scope, inputs/outputs, acceptance criteria, impact, decisions, tracking and evidence.",
    "body": """# Jira ticket

## Subtask Type
One of: New feature / Improvement / Maintenance / Spike - investigation / Experiment / A/B test / Tracking / analytics / Tech subtask

## Goal & Context (Mandatory)
- Problem:
- Current behaviour:
- Desired behaviour:
- Relevant links:

## Scope (Mandatory)
- In scope:
- Out of scope:

## Expected Inputs / Outputs
### Inputs
- Trigger / query / request:
- Preconditions:
### Outputs
- Expected response / behaviour / data output:

## Acceptance Criteria (Mandatory)
One or more scenarios:
- Given
- When
- Then

## Impact / Dependencies (Mandatory)
- Affected teams / services / markets / platforms:
- Related subtasks:
- Dependencies / blockers:
- Feature flags / experiments / versions:

## Decisions / Refinement Updates (Mandatory if applicable)
- Date:
- Decision:
- Why:
- People involved:
- Link if any:

## Tracking / Rollout
- Tracking needed? Yes / No
- Event / validation:
- Feature flag or experiment needed? Yes / No
- Rollback / post-release checks:

## Example / Evidence
- Example queries / products / payloads:
- Screenshots / videos:
- Additional notes:
""",
}


INITIATIVE_DOC = {
    "name": "Initiative overview",
    "kind": "initiative",
    "description": "Overview document for product and tech leads: idea, problem, scope, metrics, plan, discovery, delivery, tuning and status.",
    "body": """# Initiative overview

## Summary
Two or three sentences: what it is, who it is for and why now. Jira ticket, stage and the people leading it.

## Problem & Opportunity
Current situation, who suffers it and evidence (data, user quotes, tickets). What we gain by solving it.

## Scope
In scope / Out of scope. Be explicit about what is NOT included to avoid assumptions.

## Impact & Expected Metrics
Rough impact estimate: signal, expected value and confidence. Table: Metric / Baseline / Target.

## Success Metrics & Guardrails
Metrics that must improve and guardrail metrics that must not get worse. Table: Metric / Baseline / Target / How to measure.

## Definition of Done
Criteria table: # / Criteria / Definition / Pass threshold / How to measure / Blocker?

## Team & Responsibilities
Product and tech initiative leads, involved teams, designers, stakeholders. Table: Role / Person / Responsibility.

## Timeline & Milestones
Phases with dates and dependencies between them. A Mermaid gantt can go here.

## Discovery
Findings, problem statements, proposed solution, decisions taken (and why), what was explicitly removed and open questions.

## Delivery Plan
Phase / Owner / Action / Outcome. Split by area (business scope, search, storefront, validation, pre-release...).

## Rollout & Tuning
A/B test or gradual rollout, feature flags, rollback and post-release checks, and the tuning plan.

## Risks & Dependencies
What could block or derail it, with mitigation and owner.

## Status
Current state in plain words, then Action / Owner / Due / Status.

## Related Links & Documents
Jira, designs, research, legal, technical documents.
""",
}
