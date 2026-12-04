// Package artifact exposes explicit file delivery on the shared nexus MCP server.
//
// L2 | Parent: internal/mcp (L1: AGENTS.md)
// server.go binds delivery to the host's Agent, Agent round and session; paths are validated by workspace service,
// and validated deliveries are handed to an optional Recorder (the outputs panel's source).
// [PROTOCOL]: Update this header and the parent map when changing the contract.
package artifact
