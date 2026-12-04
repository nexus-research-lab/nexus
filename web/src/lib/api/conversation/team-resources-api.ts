// INPUT: 在线群文件读写请求，以及本人在线群成员与本机节点任务读取/恢复命令。
// OUTPUT: `/team/rooms/{id}/files` 文件客户端与 `/team-node` 本机授权/任务/Room 准备客户端。
// POS: 在线 Team 文件与本机节点 HTTP 传输边界；不接触设备凭据，不读取 Store。

import { applyDesktopRequestHeaders } from "@/config/desktop-runtime";
import { getAgentApiBaseUrl } from "@/config/runtime-endpoints";
import { requestApi } from "@/lib/api/core/http";
import { downloadBlob } from "@/shared/lib/browser/dom-helpers";

// ── Team Files ─────────────────────────────────────────────────────────────

export interface TeamFile {
  id: string;
  name: string;
  size: number;
  created_at: string;
  sha256?: string;
}

const filesURL = (roomId: string) => `${getAgentApiBaseUrl()}/team/rooms/${encodeURIComponent(roomId)}/files`;
const hexDigest = async (data: BufferSource) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)), (value) => value.toString(16).padStart(2, "0")).join("");

export function listTeamFiles(roomId: string, signal: AbortSignal) {
  return requestApi<TeamFile[]>(filesURL(roomId), { signal });
}

export async function uploadTeamFile(roomId: string, file: File, signal: AbortSignal) {
  if (file.size > 32 * 1024 * 1024) throw new Error("File exceeds 32 MiB");
  const digest = await hexDigest(await file.arrayBuffer());
  const command = await hexDigest(new TextEncoder().encode(`${file.name}\0${digest}`));
  signal.throwIfAborted();
  return requestApi<TeamFile>(filesURL(roomId), {
    method: "POST",
    body: file,
    timeout_ms: 60_000,
    signal,
    headers: {
      "Content-Type": "application/octet-stream",
      "X-File-Name": encodeURIComponent(file.name),
      "X-File-SHA256": digest,
      "Idempotency-Key": `file-${command}`,
    },
  });
}

export async function downloadTeamFile(roomId: string, file: Pick<TeamFile, "id" | "size">, signal: AbortSignal) {
  const url = `${filesURL(roomId)}/${encodeURIComponent(file.id)}`;
  const headers = new Headers();
  applyDesktopRequestHeaders(url, headers);
  const response = await fetch(url, { credentials: "include", headers, signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) });
  if (!response.ok) throw new Error("Download failed");
  const blob = await response.blob();
  signal.throwIfAborted();
  if (blob.size !== file.size || blob.size > 32 * 1024 * 1024) throw new Error("Invalid file size");
  return blob;
}

export async function saveTeamFile(roomId: string, file: Pick<TeamFile, "id" | "size" | "name">, signal: AbortSignal) {
  const blob = await downloadTeamFile(roomId, file, signal);
  downloadBlob(blob, file.name);
}

// ── Local Team Node ────────────────────────────────────────────────────────

const NODE_URL = `${getAgentApiBaseUrl()}/team-node`;

export function recoverTeamJob(id: string) {
  return requestApi(`${NODE_URL}/jobs/recover`, { method: "POST", body: { job_id: id } });
}

export interface TeamNodeView {
  node_id?: string;
  state: "disconnected" | "pending" | "authorized" | "revoking" | "revoked";
  name?: string;
  agent_ids: string[];
  candidates: Array<{ id: string; name: string }>;
  execution_available: boolean;
  execution_enabled?: boolean;
  jobs?: Array<{ id: string; agent_id: string; state: "claiming" | "ready" | "running" | "draining" | "review_required" | "completed" | "failed" | "cancelled"; room_id?: string; conversation_id?: string; local_agent_id?: string; round_id?: string; source_room_id?: string; source_message_id?: string; delivery_id?: string }>;
}

export function getTeamNode(signal?: AbortSignal, query?: { roomId: string; messageIds: string[]; jobId?: string | null }) {
  const params = new URLSearchParams();
  if (query) {
    params.set("room_id", query.roomId);
    for (const id of query.messageIds) params.append("message_id", id);
    if (query.jobId) params.set("job_id", query.jobId);
  }
  return requestApi<TeamNodeView>(`${NODE_URL}${query ? `?${params}` : ""}`, { method: "GET", signal });
}

export type TeamNodeJob = NonNullable<TeamNodeView["jobs"]>[number] & { failure_code?: string };

export interface TeamRoomBinding {
  agent_id: string;
  local_agent_id: string;
  room_id: string;
  conversation_id: string;
}

export function prepareTeamRoom(roomId: string, signal?: AbortSignal) {
  return requestApi<TeamRoomBinding[]>(`${NODE_URL}/room`, { method: "POST", body: { room_id: roomId }, signal });
}

export function prepareTeamRooms(roomIds: string[], signal?: AbortSignal) {
  return requestApi<TeamRoomBinding[]>(`${NODE_URL}/room`, { method: "POST", body: { room_ids: roomIds }, signal });
}
