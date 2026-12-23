// INPUT: the published computer command contract.
// OUTPUT: assertions that guidance stays read-only and closed.
// POS: contract tests for on-screen guidance operations.
package computer

import (
	"testing"

	"github.com/nexus-research-lab/nexus/internal/mcp/command"
)

func TestGuidanceOperationsStayReadOnly(t *testing.T) {
	for _, name := range []string{"point_to", "annotate"} {
		contract, err := command.BuildContract(command.DomainComputer, "get_computer", name, BuildAll(nil, "owner-a", "round-a"))
		if err != nil {
			t.Fatal(err)
		}
		if len(contract.Operations) != 1 || contract.Operations[0].Kind == "mutation" ||
			contract.Operations[0].InputSchema["additionalProperties"] != false {
			t.Fatalf("%s contract = %#v", name, contract.Operations)
		}
	}
}
