package goal

import (
	"github.com/nexus-research-lab/nexus/internal/storage"
	"github.com/nexus-research-lab/nexus/internal/storage/jsoncodec"
)

var (
	nullString       = storage.NullString
	nullInt64Pointer = storage.NullInt64Pointer
	nullableTime     = storage.NullTime
)

func marshalMap(value map[string]any) string {
	payload, err := jsoncodec.MarshalMap(value)
	if err != nil {
		return "{}"
	}
	return payload
}
