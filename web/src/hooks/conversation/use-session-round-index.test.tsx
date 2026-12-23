// INPUT: a session that does not exist until its first message.
// OUTPUT: no false error, one read after the first round, real failures still visible.
// POS: regression for the history notice shown in a new assistant chat.
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { ApiRequestError } from "@/lib/api/core/http-error";

import { useSessionRoundIndex } from "./use-session-round-index";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/conversation/session-api", () => ({ getSessionRoundIndexApi: read }));
beforeEach(() => { read.mockReset(); });

it("waits for the first round of a session that does not exist yet", async () => {
  read.mockRejectedValue(new ApiRequestError("missing", 404));
  const view = renderHook(({ round }: { round: string | null }) => useSessionRoundIndex("s", round), {
    initialProps: { round: null as string | null },
  });
  await waitFor(() => expect(view.result.current.isLoading).toBe(false));
  expect(view.result.current.error).toBeNull();
  expect(read).toHaveBeenCalledOnce();

  read.mockResolvedValue([]);
  view.rerender({ round: "r1" });
  await waitFor(() => expect(view.result.current.hasSuccessfulSnapshot).toBe(true));
  view.rerender({ round: "r2" });
  expect(read).toHaveBeenCalledTimes(2);
});

it("still reports other failures without retrying them", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  read.mockRejectedValue(new ApiRequestError("broken", 500));
  const view = renderHook(() => useSessionRoundIndex("s", "r1"));
  await waitFor(() => expect(view.result.current.error).not.toBeNull());
  expect(read).toHaveBeenCalledOnce();
});
