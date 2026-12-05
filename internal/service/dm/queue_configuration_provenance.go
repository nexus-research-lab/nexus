// INPUT: normalized DM queue items and the current Agent/session boundary.
// OUTPUT: durable direct-user admission records and one-time dispatch claims.
// POS: DM queue-to-configuration capability trust bridge.
package dm

import (
	"context"
	"errors"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/service/runtimehost"
	queueadmissionstore "github.com/nexus-research-lab/nexus/internal/storage/queueadmission"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

func normalizedDMQueueItem(location workspacestore.InputQueueLocation, item protocol.InputQueueItem, agentID string) protocol.InputQueueItem {
	item.AgentID = agentID
	item.SessionKey = strings.TrimSpace(location.SessionKey)
	item.OwnerUserID = strings.TrimSpace(location.OwnerUserID)
	return item
}

func (s *Service) recordTrustedQueueAdmission(ctx context.Context, location workspacestore.InputQueueLocation, item protocol.InputQueueItem, trusted bool) error {
	if !trusted {
		return nil
	}
	agentID := runtimehost.InputQueueLocationAgentID(location)
	if !trustedDMWebSocketSession(location.SessionKey, agentID) {
		return nil
	}
	return s.RecordTrustedQueueAdmission(ctx, location, normalizedDMQueueItem(location, item, agentID))
}

func (s *Service) claimTrustedQueueAdmission(ctx context.Context, normalizedSessionKey string, location workspacestore.InputQueueLocation, item protocol.InputQueueItem) (queueadmissionstore.Claim, bool, error) {
	if s.QueueTrust == nil || item.Source != protocol.InputQueueSourceUser {
		return queueadmissionstore.Claim{}, false, nil
	}
	agentID := runtimehost.InputQueueLocationAgentID(location)
	if !trustedDMWebSocketSession(normalizedSessionKey, agentID) || strings.TrimSpace(location.SessionKey) != strings.TrimSpace(normalizedSessionKey) {
		return queueadmissionstore.Claim{}, false, nil
	}
	agentValue, err := s.Agents.GetAgent(ctx, agentID)
	if err != nil {
		return queueadmissionstore.Claim{}, false, err
	}
	if strings.TrimSpace(agentValue.OwnerUserID) != strings.TrimSpace(location.OwnerUserID) {
		return queueadmissionstore.Claim{}, false, errors.New("queued DM agent owner changed before dispatch")
	}
	return s.ClaimTrustedQueueAdmission(ctx, location, normalizedDMQueueItem(location, item, agentID))
}

func (s *Service) revokeQueueAdmission(ctx context.Context, location workspacestore.InputQueueLocation, item protocol.InputQueueItem) error {
	agentID := runtimehost.InputQueueLocationAgentID(location)
	if agentID == "" {
		return nil
	}
	return s.RevokeTrustedQueueAdmission(ctx, location, normalizedDMQueueItem(location, item, agentID))
}

func inputQueueItemByID(items []protocol.InputQueueItem, itemID string) (protocol.InputQueueItem, bool) {
	return runtimehost.InputQueueItemByID(items, itemID)
}
