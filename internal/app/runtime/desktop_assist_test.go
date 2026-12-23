// INPUT: 助手轮次的不同权限档位与真人决定。
// OUTPUT: 完全访问不逐个应用询问，其他档位每个应用问一次，发送/付款/删除任何档位都要问。
// POS: 桌面助手同意边界回归。
package runtime

import (
	"context"
	"testing"

	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	"github.com/nexus-research-lab/nexus-cua/sdk/go/assist/operate"
)

type askedPermissions struct {
	allow bool
	tools []string
}

func (p *askedPermissions) RequestPermissionWithID(_ context.Context, _ string, request sdkpermission.Request) (sdkpermission.Decision, string, error) {
	p.tools = append(p.tools, request.ToolName)
	if p.allow {
		return sdkpermission.Allow(request.Input, nil), "", nil
	}
	return sdkpermission.Deny("no", false), "", nil
}

func TestDesktopAssistConsent(t *testing.T) {
	ctx, app := context.Background(), operate.App{Name: "Mail", ApplicationID: "mail"}
	asked := &askedPermissions{}
	full := desktopAssistConsent(asked, "s", true, nil)
	if full.Authorize(ctx, app) != nil || full.Resume == nil || full.Resume(ctx, app) != nil || len(asked.tools) != 0 {
		t.Fatal("full access must not ask per app")
	}
	if full.Confirm(ctx, app, operate.Step{Do: "click"}, "发送") == nil || len(asked.tools) != 1 {
		t.Fatal("sending must be confirmed even with full access")
	}
	limited := desktopAssistConsent(asked, "s", false, nil)
	if limited.Authorize(ctx, app) == nil || limited.Resume != nil {
		t.Fatal("other modes need the user for the app and for continuing after a takeover")
	}
	asked.allow, asked.tools = true, nil
	if limited.Authorize(ctx, app) != nil || limited.Authorize(ctx, app) != nil || len(asked.tools) != 1 {
		t.Fatalf("one approval covers the app for this round: %v", asked.tools)
	}
}
