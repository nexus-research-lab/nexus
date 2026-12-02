import {
  matchesUiSearchFields,
  normalizeUiSearchText,
} from "@/shared/ui/form/search-query";
import type { Agent } from "@/types/agent/agent";

export const CONTACTS_DEFAULT_PROVIDER_FILTER = "__follow_default__";

export function matchesContactsSearch(agent: Agent, query: string): boolean {
  return matchesUiSearchFields(query, [
    agent.name,
    agent.display_name,
    agent.headline,
    agent.profile_markdown,
    agent.description,
    agent.workspace_path,
    agent.status,
    agent.options.provider,
    agent.options.permission_mode,
    ...(agent.business_tags ?? []),
  ]);
}

export interface ContactsDirectoryFilters {
  permissionMode: string;
  provider: string;
  query: string;
  tag: string;
}

export function filterContactsAgents(
  agents: Agent[],
  filters: ContactsDirectoryFilters,
): Agent[] {
  const normalizedTag = normalizeUiSearchText(filters.tag);
  return agents.filter((agent) => {
    const provider = agent.options.provider?.trim()
      || CONTACTS_DEFAULT_PROVIDER_FILTER;
    const permissionMode = agent.options.permission_mode?.trim() || "default";
    return matchesContactsSearch(agent, filters.query)
      && (!normalizedTag || agent.business_tags?.some(
        (tag) => normalizeUiSearchText(tag) === normalizedTag,
      ))
      && (!filters.provider || provider === filters.provider)
      && (!filters.permissionMode || permissionMode === filters.permissionMode);
  });
}

export function getContactsDirectoryBusinessTags(agents: Agent[]): string[] {
  return uniqueSortedValues(agents.flatMap((agent) => agent.business_tags ?? []));
}

export function getContactsDirectoryProviders(agents: Agent[]): string[] {
  return uniqueSortedValues(agents.map((agent) => (
    agent.options.provider?.trim() || CONTACTS_DEFAULT_PROVIDER_FILTER
  )));
}

export function getContactsDirectoryPermissionModes(agents: Agent[]): string[] {
  return uniqueSortedValues(agents.map((agent) => (
    agent.options.permission_mode?.trim() || "default"
  )));
}

function uniqueSortedValues(values: string[]): string[] {
  const uniqueValues = new Map<string, string>();
  for (const value of values) {
    const trimmedValue = value.trim();
    if (trimmedValue && !uniqueValues.has(trimmedValue.toLowerCase())) {
      uniqueValues.set(trimmedValue.toLowerCase(), trimmedValue);
    }
  }
  return [...uniqueValues.values()].sort((left, right) => left.localeCompare(right));
}

/** 工牌编号按加入顺序（创建时间、再按 ID）从 1 开始，筛选与搜索不改变编号。 */
export function getContactsAgentSerials(agents: Agent[]): Map<string, number> {
  const ordered = [...agents].sort((left, right) =>
    left.created_at - right.created_at || left.agent_id.localeCompare(right.agent_id));
  return new Map(ordered.map((agent, index) => [agent.agent_id, index + 1]));
}
