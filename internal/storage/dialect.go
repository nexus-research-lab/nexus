package storage

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
)

// MigrationDirName 返回数据库驱动对应的 migration 目录名。
func MigrationDirName(driver string) string {
	switch strings.ToLower(driver) {
	case "postgres", "postgresql", "pg":
		return "postgres"
	default:
		return "sqlite"
	}
}

// GooseDialect 返回 goose 识别的方言名。
func GooseDialect(driver string) string {
	switch strings.ToLower(driver) {
	case "postgres", "postgresql", "pg":
		return "postgres"
	default:
		return "sqlite3"
	}
}

// NormalizeSQLDriver 把配置里的数据库驱动名规范化为 database/sql 名称。
func NormalizeSQLDriver(driver string) string {
	switch strings.ToLower(driver) {
	case "postgres", "postgresql", "pg":
		return "pgx"
	default:
		return "sqlite"
	}
}

// IsSQLiteSQLDriver 判断 database/sql 驱动名是否为 SQLite。
func IsSQLiteSQLDriver(driver string) bool {
	switch strings.ToLower(strings.TrimSpace(driver)) {
	case "sqlite", "sqlite3":
		return true
	default:
		return false
	}
}

// SQLDialect 封装数据库方言中实际分叉的 SQL 片段。
type SQLDialect struct {
	postgres bool
}

func NewSQLDialect(driver string) SQLDialect {
	return SQLDialect{postgres: NormalizeSQLDriver(driver) == "pgx"}
}

// IsPostgres 返回当前方言是否为 PostgreSQL。
func (d SQLDialect) IsPostgres() bool {
	return d.postgres
}

// Rebind 把以 `?` 编写的 SQL 占位符按方言重绑为 PostgreSQL 的 `$1, $2, ...`；
// 忽略单引号字符串字面量、双引号标识符以及 SQL 注释中的 `?`。SQLite 直接原样返回。
func (d SQLDialect) Rebind(query string) string {
	if !d.postgres || !strings.ContainsRune(query, '?') {
		return query
	}
	var b strings.Builder
	b.Grow(len(query) + 16)
	argIndex := 1
	for i := 0; i < len(query); {
		ch := query[i]
		switch {
		case ch == '\'':
			start := i
			i++
			for i < len(query) {
				if query[i] == '\'' {
					i++
					if i < len(query) && query[i] == '\'' {
						i++
						continue
					}
					break
				}
				i++
			}
			b.WriteString(query[start:i])
		case ch == '"':
			start := i
			i++
			for i < len(query) {
				if query[i] == '"' {
					i++
					if i < len(query) && query[i] == '"' {
						i++
						continue
					}
					break
				}
				i++
			}
			b.WriteString(query[start:i])
		case ch == '-' && i+1 < len(query) && query[i+1] == '-':
			start := i
			i += 2
			for i < len(query) && query[i] != '\n' {
				i++
			}
			b.WriteString(query[start:i])
		case ch == '/' && i+1 < len(query) && query[i+1] == '*':
			start := i
			i += 2
			for i+1 < len(query) && !(query[i] == '*' && query[i+1] == '/') {
				i++
			}
			if i+1 < len(query) {
				i += 2
			} else {
				i = len(query)
			}
			b.WriteString(query[start:i])
		case ch == '?':
			b.WriteByte('$')
			b.WriteString(strconv.Itoa(argIndex))
			argIndex++
			i++
		default:
			b.WriteByte(ch)
			i++
		}
	}
	return b.String()
}

// Placeholders 返回 count 个以逗号分隔的 `?` 占位符，供配合 Rebind 使用。
func Placeholders(count int) string {
	if count <= 0 {
		return ""
	}
	return strings.Repeat("?,", count-1) + "?"
}

// JSONPlaceholder 返回用于配合 Rebind 的单值 JSON 占位符表达式。
func (d SQLDialect) JSONPlaceholder() string {
	if d.postgres {
		return "?::json"
	}
	return "json(?)"
}

// JSONTextSetExpr 返回用于配合 Rebind 的 JSON 字符串数组展开子查询。
func (d SQLDialect) JSONTextSetExpr() string {
	if d.postgres {
		return "SELECT jsonb_array_elements_text(?::jsonb)"
	}
	return "SELECT value FROM json_each(?)"
}

// JSONArrayRowsExpr 返回用于配合 Rebind 的 JSON 数组展开 FROM 项。
func (d SQLDialect) JSONArrayRowsExpr(alias string) string {
	if d.postgres {
		return "jsonb_array_elements(?::jsonb) AS " + alias + "(value)"
	}
	return "json_each(?) AS " + alias
}

func (d SQLDialect) Bind(index int) string {
	if d.postgres {
		return fmt.Sprintf("$%d", index)
	}
	return "?"
}

func (d SQLDialect) BindList(count int) string {
	items := make([]string, 0, count)
	for index := 1; index <= count; index++ {
		items = append(items, d.Bind(index))
	}
	return strings.Join(items, ",")
}

func (d SQLDialect) TrueValue() string {
	if d.postgres {
		return "true"
	}
	return "1"
}

func (d SQLDialect) FalseValue() string {
	if d.postgres {
		return "false"
	}
	return "0"
}

func (d SQLDialect) CurrentTimestamp() string {
	if d.postgres {
		return "now()"
	}
	return "CURRENT_TIMESTAMP"
}

// TimestampValue 返回适合当前 SQL 方言比较和写入的时间值。
func (d SQLDialect) TimestampValue(value time.Time) any {
	normalized := value.UTC()
	if d.postgres {
		return normalized
	}
	return normalized.Format("2006-01-02 15:04:05.999999999")
}

func (d SQLDialect) JSONText(expression string) string {
	if d.postgres {
		return expression + "::text"
	}
	return expression
}

func (d SQLDialect) JSONValue(index int) string {
	bind := d.Bind(index)
	if d.postgres {
		return bind + "::json"
	}
	return "json(" + bind + ")"
}

// JSONTextSet 返回把 JSON 字符串数组参数展开为单列集合的子查询，供 `IN (...)` 使用。
// 整个集合只占一个绑定位：SQL 文本不随元素数量变化，避免按批拼占位符后每批重新解析。
func (d SQLDialect) JSONTextSet(index int) string {
	if d.postgres {
		return "SELECT jsonb_array_elements_text(" + d.Bind(index) + "::jsonb)"
	}
	return "SELECT value FROM json_each(" + d.Bind(index) + ")"
}

// JSONArrayRows 返回把 JSON 数组参数展开为行的 FROM 项，元素以 alias.value 访问（JSON 值）。
func (d SQLDialect) JSONArrayRows(index int, alias string) string {
	if d.postgres {
		return "jsonb_array_elements(" + d.Bind(index) + "::jsonb) AS " + alias + "(value)"
	}
	return "json_each(" + d.Bind(index) + ") AS " + alias
}

func (d SQLDialect) InsertIgnoreInto(table string) string {
	if d.postgres {
		return "INSERT INTO " + table
	}
	return "INSERT OR IGNORE INTO " + table
}

func (d SQLDialect) InsertIgnoreSuffix() string {
	if d.postgres {
		return "\nON CONFLICT DO NOTHING"
	}
	return ""
}

// NormalizeDatabaseURL 把配置格式转为 Go SQL 驱动可识别的 DSN。
func NormalizeDatabaseURL(raw string) string {
	normalized := strings.TrimSpace(raw)
	normalized = trimSQLiteScheme(normalized)
	return appfs.ExpandHomePath(normalized)
}

func trimSQLiteScheme(value string) string {
	lower := strings.ToLower(value)
	switch {
	case strings.HasPrefix(lower, "sqlite:///"):
		return value[len("sqlite:///"):]
	case strings.HasPrefix(lower, "sqlite://"):
		return value[len("sqlite://"):]
	default:
		return value
	}
}
