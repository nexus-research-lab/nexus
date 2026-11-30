// INPUT: Tour registration changes during active navigation.
// OUTPUT: Unregistered tours close without interrupting immediate replacement or another tour; completion persists once.
// POS: Provider lifecycle regression; overlay rendering is isolated.
import { act, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { expect, it, vi } from "vitest";
import { OnboardingTourProvider } from "./tour-provider";
import { useOnboardingTour } from "./use-onboarding-tour";
import type { OnboardingTourContextValue } from "./tour-contract";
const hydration = vi.hoisted(() => vi.fn(async () => ({ completedTours: {} as Record<string, boolean> })));
const writeCompletedTours = vi.hoisted(() => vi.fn());
vi.mock("./tour-state", () => ({
  readCompletedTours: () => ({}), hydrateOnboardingStateFromDesktop: hydration,
  writeCompletedTours, resetAllTourState: vi.fn(),
}));
vi.mock("./overlay/tour-overlay", () => ({ OnboardingTourOverlay: () => null }));
let api: OnboardingTourContextValue;
function Consumer() { api = useOnboardingTour(); return <output>{api.activeTourId ?? "none"}</output>; }
const tour = (id: string) => ({ id, steps: [{ id: "one", title: "Step", description: "Details" }] });

it("closes an unregistered active tour", async () => {
  render(<OnboardingTourProvider><Consumer /></OnboardingTourProvider>);
  await act(async () => { api.registerTour(tour("a")); api.startTour("a"); });
  expect(screen.getByText("a")).toBeTruthy();
  await act(async () => { api.unregisterTour("a"); });
  await waitFor(() => expect(screen.getByText("none")).toBeTruthy());
});

it("preserves same-turn registration updates and another active tour", async () => {
  render(<OnboardingTourProvider><Consumer /></OnboardingTourProvider>);
  await act(async () => { api.registerTour(tour("a")); api.startTour("a"); });
  await act(async () => { api.unregisterTour("a"); api.registerTour(tour("a")); });
  expect(screen.getByText("a")).toBeTruthy();
  await act(async () => { api.unregisterTour("a"); api.registerTour(tour("b")); api.startTour("b"); });
  expect(screen.getByText("b")).toBeTruthy();
});


it("does not restore completed tours when hydration finishes after explicit reset", async () => {
  let finish!: (value: { completedTours: Record<string, boolean> }) => void;
  hydration.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  render(<OnboardingTourProvider><Consumer /></OnboardingTourProvider>);
  act(() => api.resetAllTours());
  await act(async () => finish({ completedTours: { a: true } }));
  expect(api.hasCompletedTour("a")).toBe(false);
  expect(api.isTourStateReady).toBe(true);
});

it("records a completed tour once under StrictMode", async () => {
  writeCompletedTours.mockClear();
  render(<StrictMode><OnboardingTourProvider><Consumer /></OnboardingTourProvider></StrictMode>);
  await act(async () => { api.registerTour(tour("a")); api.startTour("a"); });
  const closeTour = api.closeTour;
  // 双击完成或 Escape 与点击同帧触发时，只记录一次完成。
  await act(async () => { closeTour({ completed: true }); closeTour({ completed: true }); });
  expect(screen.getByText("none")).toBeTruthy();
  expect(api.closeTour).toBe(closeTour);
  expect(api.hasCompletedTour("a")).toBe(true);
  expect(writeCompletedTours).toHaveBeenCalledTimes(1);
  expect(writeCompletedTours).toHaveBeenCalledWith({ a: true });
});
