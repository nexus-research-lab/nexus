// INPUT: WorkGraph logical-key 有向图、输出范围声明与硬依赖边。
// OUTPUT: 确定性环检测、logical_key 格式校验与输出范围冲突检查。
// POS: service/orchestration 与 storage/orchestration 共用的纯图校验原语。
package protocol

import (
	"regexp"
	"slices"
)

var workLogicalKeyPattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]{0,63}$`)

// IsValidWorkLogicalKey 校验 WorkGraph logical_key 标识符格式。
func IsValidWorkLogicalKey(value string) bool {
	return workLogicalKeyPattern.MatchString(value)
}

// FirstWorkGraphCycle 按节点与出边字典序返回有向图中的首个环，无环时返回 nil。
func FirstWorkGraphCycle(graph map[string][]string) []string {
	const (
		unseen   = 0
		visiting = 1
		visited  = 2
	)
	state := make(map[string]int, len(graph))
	stack := make([]string, 0, len(graph))
	var visit func(string) []string
	visit = func(node string) []string {
		switch state[node] {
		case visited:
			return nil
		case visiting:
			index := slices.Index(stack, node)
			if index < 0 {
				return []string{node, node}
			}
			return append(append([]string(nil), stack[index:]...), node)
		}
		state[node] = visiting
		stack = append(stack, node)
		deps := slices.Clone(graph[node])
		slices.Sort(deps)
		for _, dep := range deps {
			if cycle := visit(dep); len(cycle) > 0 {
				return cycle
			}
		}
		stack = stack[:len(stack)-1]
		state[node] = visited
		return nil
	}
	nodes := make([]string, 0, len(graph))
	for node := range graph {
		nodes = append(nodes, node)
	}
	slices.Sort(nodes)
	for _, node := range nodes {
		if cycle := visit(node); len(cycle) > 0 {
			return cycle
		}
	}
	return nil
}

// WorkGraphScopeItem 描述参与输出范围冲突校验的单个 Work Item 视图。
type WorkGraphScopeItem struct {
	LogicalKey       string
	HardDependencies []string
	OutputScopes     []WorkOutputScope
}

// WorkGraphScopeViolationKind 区分同项重复、跨项独占冲突与非法范围。
type WorkGraphScopeViolationKind int

const (
	WorkGraphScopeViolationInvalid WorkGraphScopeViolationKind = iota + 1
	WorkGraphScopeViolationDuplicate
	WorkGraphScopeViolationConflict
)

// WorkGraphScopeViolation 描述输出范围校验的首个违例。
type WorkGraphScopeViolation struct {
	Kind            WorkGraphScopeViolationKind
	LogicalKey      string
	OtherLogicalKey string
	Scope           string
	Err             error
}

// ValidateWorkGraphOutputScopes 校验所有 Work Item 的输出范围唯一性与跨项独占冲突。
func ValidateWorkGraphOutputScopes(items []WorkGraphScopeItem) *WorkGraphScopeViolation {
	type claim struct {
		logicalKey string
		scope      WorkOutputScope
	}
	hardDeps := make(map[string][]string, len(items))
	for _, item := range items {
		if len(item.HardDependencies) > 0 {
			hardDeps[item.LogicalKey] = item.HardDependencies
		}
	}
	claims := make([]claim, 0)
	for _, item := range items {
		seen := make(map[string]struct{}, len(item.OutputScopes))
		for _, scope := range item.OutputScopes {
			key, err := WorkOutputScopeComparisonKey(scope)
			if err != nil {
				return &WorkGraphScopeViolation{Kind: WorkGraphScopeViolationInvalid, LogicalKey: item.LogicalKey, Scope: scope.Scope, Err: err}
			}
			if _, dup := seen[key]; dup {
				return &WorkGraphScopeViolation{Kind: WorkGraphScopeViolationDuplicate, LogicalKey: item.LogicalKey, Scope: scope.Scope}
			}
			seen[key] = struct{}{}
			for _, existing := range claims {
				if existing.logicalKey == item.LogicalKey {
					continue
				}
				conflict, err := WorkOutputClaimsConflict(item.LogicalKey, scope, existing.logicalKey, existing.scope, hardDeps)
				if err != nil {
					return &WorkGraphScopeViolation{Kind: WorkGraphScopeViolationInvalid, LogicalKey: item.LogicalKey, Scope: scope.Scope, Err: err}
				}
				if conflict {
					return &WorkGraphScopeViolation{Kind: WorkGraphScopeViolationConflict, LogicalKey: item.LogicalKey, OtherLogicalKey: existing.logicalKey, Scope: scope.Scope}
				}
			}
			claims = append(claims, claim{logicalKey: item.LogicalKey, scope: scope})
		}
	}
	return nil
}
