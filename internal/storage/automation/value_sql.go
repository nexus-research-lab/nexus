package automation

import (
	"database/sql"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/storage"
)

var (
	nullString        = storage.NullString
	nullableString    = storage.NullStringPointer
	nullStringPointer = storage.NullStringPointer
	nullableTime      = storage.NullTime
	nullTimePointer   = storage.NullTimePointer
)

func nullIntPointer(value *int) any {
	if value == nil {
		return nil
	}
	return *value
}

func nullStringToPointer(value sql.NullString) *string {
	if !value.Valid {
		return nil
	}
	result := strings.TrimSpace(value.String)
	return &result
}

func nullStringValue(value sql.NullString) string {
	if !value.Valid {
		return ""
	}
	return strings.TrimSpace(value.String)
}

func nullIntToPointer(value sql.NullInt64) *int {
	if !value.Valid {
		return nil
	}
	result := int(value.Int64)
	return &result
}
