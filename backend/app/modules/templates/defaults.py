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


# sha256 of earlier seeded bodies; an untouched copy is upgraded to the current one by seed_defaults
LEGACY_INITIATIVE_HASHES = ["e014ec2bc5a2c1db0e6e9c5e2be415085d0e3bdc54ddd4252b2ac19c6b11eb56"]

INITIATIVE_DOC = {
    "name": "Initiative overview",
    "kind": "initiative",
    "description": "Overview document for product and tech leads: one section per initiative stage (Prep, Discovery, Plan, Ship, Tune) plus problem, scope, metrics, risks and status.",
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

## Prep
Impact data (signal / value table), responsible people (role / person) and Slack channel.
Prep checklist (mark each Done / Ongoing / Pending): problem described with data; workshop completed and scope summarised; design started; tech lead assigned; feasibility check completed; topic planned within the cycle.

## Discovery
Discovery checklist: design finalised and reviewed; topic decomposed and in Jira; dev team has no open blocking questions; involved teams informed; delivery plan on roadmap; Ship and Tune scope defined; dashboard checked or requested; Ship due date set.
Then findings, problem statements (P1, P2...), proposed solution, decisions taken (and why), what was explicitly removed and open questions.

## Plan
Delivery plan: Phase / Owner / Action / Outcome, split by area (business scope, search, storefront, validation, pre-release...). Phases with dates and dependencies between them; a Mermaid gantt fits here.

## Ship
What is released and how: rollout or A/B test, feature flags, release checklist, due date, rollback plan and post-release checks.

## Tune
After release: metrics to watch against their targets and guardrails, tuning actions, learnings and the decision (keep, iterate or roll back).

## Risks & Dependencies
What could block or derail it, with mitigation and owner.

## Status
Current state in plain words, then Action / Owner / Due / Status.

## Related Links & Documents
Jira, designs, research, legal, technical documents.
""",
}
