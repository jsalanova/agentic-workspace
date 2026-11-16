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
