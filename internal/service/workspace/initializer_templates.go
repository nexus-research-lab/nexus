package workspace

import agentsvc "github.com/nexus-research-lab/nexus/internal/service/agent"

var defaultWorkspaceTemplates = map[string]string{
	"agents": agentsvc.DefaultProfileTemplate(),
	"user": `setup_status: unconfigured

## Setup Required

This file is the user's durable profile. It starts as a setup template.

Never delay or pad a task for setup. If the user opens with a task, do the task first and fill in profile details as they come up. Only when the user opens with a greeting or no task, ask once, in one short message, for:

- Name and preferred name
- Preferred language
- Contact / platform IDs
- Stable collaboration preferences

After the user provides enough details, replace this entire file with a configured profile. Set setup_status to configured. Do not keep this setup guide after configuration.

## User Profile

- Name:
- Preferred name:
- Preferred language:
- Contact / platform IDs:

## Preferences

- Reply style:
- Disliked phrases:
- Current focus:

## After Setup

Replace this template instead of appending below it.
`,
	"soul": `## Personality

-

## Tone

-

## Emotion

-
`,
	"tools": `## Tool Notes

-

## Skill Notes

-

## Constraints

-
`,
}

var mainAgentWorkspaceTemplates = map[string]string{
	"user": defaultWorkspaceTemplates["user"],
	"soul": defaultWorkspaceTemplates["soul"],
}
