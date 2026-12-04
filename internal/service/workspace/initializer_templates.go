package workspace

import (
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
	agentsvc "github.com/nexus-research-lab/nexus/internal/service/agent"
)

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

var workspaceFiles = map[string]string{
	"agents": "AGENTS.md",
	"user":   "USER.md",
	"soul":   "SOUL.md",
	"tools":  "TOOLS.md",
}

func ensureWorkspaceTemplateFile(root *confinedfs.Root, targetPath string, content string) error {
	rendered := strings.TrimSpace(content)
	if rendered == "" {
		return nil
	}
	if _, err := root.Lstat(targetPath); err != nil {
		if os.IsNotExist(err) {
			return root.WriteFileAtomic(targetPath, []byte(rendered+"\n"), workspaceFileMode())
		}
		return err
	}
	return nil
}

func buildTemplateContext(agentID string, agentName string, workspacePath string, createdAt time.Time) map[string]string {
	timestamp := createdAt
	if timestamp.IsZero() {
		timestamp = time.Now()
	}
	return map[string]string{
		"agent_id":     agentID,
		"agent_name":   agentName,
		"created_at":   timestamp.Format("2006-01-02 15:04:05"),
		"project_root": projectRoot(),
		"workspace":    filepath.Clean(workspacePath),
	}
}

func renderTemplate(raw string, context map[string]string) string {
	replacerArgs := make([]string, 0, len(context)*2)
	for key, value := range context {
		replacerArgs = append(replacerArgs, "{"+key+"}", value)
	}
	return strings.NewReplacer(replacerArgs...).Replace(raw)
}

func workspaceTemplate(key string, isMainAgent bool) string {
	if isMainAgent {
		return mainAgentWorkspaceTemplates[key]
	}
	return defaultWorkspaceTemplates[key]
}
