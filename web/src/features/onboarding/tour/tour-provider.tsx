// INPUT: 页面注册的引导、完成状态与导航动作。
// OUTPUT: 活动引导及持久完成投影；注销后释放活动身份。
// POS: 引导 Provider，不解释页面路由或目标几何；迟到宿主读取不得覆盖本轮完成或重置。
"use client";

import {
  lazy,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  Suspense,
} from "react";

import { ONBOARDING_TOUR_CONTEXT } from "@/features/onboarding/tour/tour-context";
import type {
  OnboardingTourContextValue,
  OnboardingTourDefinition,
} from "@/features/onboarding/tour/tour-contract";
import {
  hydrateOnboardingStateFromDesktop,
  readCompletedTours,
  resetAllTourState,
  writeCompletedTours,
} from "@/features/onboarding/tour/tour-state";

interface ActiveTourState {
  tourId: string;
  stepIndex: number;
}

const OnboardingTourOverlay = lazy(() =>
  import("@/features/onboarding/tour/overlay/tour-overlay").then((m) => ({
    default: m.OnboardingTourOverlay,
  })),
);

function clampStepIndex(stepIndex: number, stepsCount: number): number {
  if (stepsCount <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(stepIndex, stepsCount - 1));
}

export function OnboardingTourProvider({ children }: { children: ReactNode }) {
  const toursRef = useRef<Record<string, OnboardingTourDefinition>>({});
  const [completedTours, setCompletedTours] = useState<Record<string, boolean>>(
    () => readCompletedTours(),
  );
  const [activeTour, setActiveTour] = useState<ActiveTourState | null>(null);
  const [isTourStateReady, setIsTourStateReady] = useState(false);
  const [resetVersion, setResetVersion] = useState(0);
  const completionRevision = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const revision = completionRevision.current;
    void hydrateOnboardingStateFromDesktop().then((state) => {
      if (cancelled) {
        return;
      }
      if (revision === completionRevision.current) {
        setCompletedTours(state.completedTours);
      }
      setIsTourStateReady(true);
    }).catch(() => {
      if (!cancelled) {
        setIsTourStateReady(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const registerTour = useCallback((tour: OnboardingTourDefinition) => {
    toursRef.current[tour.id] = tour;
  }, []);

  const unregisterTour = useCallback((tourId: string) => {
    delete toursRef.current[tourId];
    // Effect cleanup may be immediately followed by registration of updated copy.
    queueMicrotask(() => {
      if (toursRef.current[tourId]) return;
      setActiveTour((current) => current?.tourId === tourId ? null : current);
    });
  }, []);

  const startTour = useCallback((tourId: string) => {
    const tour = toursRef.current[tourId];
    if (!tour || tour.steps.length === 0) {
      return;
    }

    setActiveTour({
      tourId: tourId,
      stepIndex: 0,
    });
  }, []);

  const activeTourId = activeTour?.tourId ?? null;
  // closeTour 保持稳定身份（Overlay 的监听依赖它），并在同一帧重复关闭时只记录一次完成。
  const activeTourIdRef = useRef(activeTourId);
  const completedToursRef = useRef(completedTours);
  useLayoutEffect(() => {
    activeTourIdRef.current = activeTourId;
  }, [activeTourId]);
  useLayoutEffect(() => {
    completedToursRef.current = completedTours;
  }, [completedTours]);

  // 完成记录在事件中直接提交，updater 保持纯函数，StrictMode/并发重放不会重复写入。
  const closeTour = useCallback((options?: { completed?: boolean }) => {
    if (options?.completed) completionRevision.current += 1;
    const tourId = activeTourIdRef.current;
    activeTourIdRef.current = null;
    setActiveTour(null);
    if (!options?.completed || !tourId) {
      return;
    }
    const nextValue = {
      ...completedToursRef.current,
      [tourId]: true,
    };
    completedToursRef.current = nextValue;
    setCompletedTours(nextValue);
    writeCompletedTours(nextValue);
  }, []);

  const nextStep = useCallback(() => {
    setActiveTour((currentTour) => {
      if (!currentTour) {
        return null;
      }
      const currentDefinition = toursRef.current[currentTour.tourId];
      if (!currentDefinition) {
        return null;
      }
      const nextIndex = clampStepIndex(
        currentTour.stepIndex + 1,
        currentDefinition.steps.length,
      );
      return {
        ...currentTour,
        stepIndex: nextIndex,
      };
    });
  }, []);

  const previousStep = useCallback(() => {
    setActiveTour((currentTour) => {
      if (!currentTour) {
        return null;
      }
      const currentDefinition = toursRef.current[currentTour.tourId];
      if (!currentDefinition) {
        return null;
      }
      const nextIndex = clampStepIndex(
        currentTour.stepIndex - 1,
        currentDefinition.steps.length,
      );
      return {
        ...currentTour,
        stepIndex: nextIndex,
      };
    });
  }, []);

  const hasCompletedTour = useCallback((tourId: string) => {
    return Boolean(completedTours[tourId]);
  }, [completedTours]);

  const isTourRegistered = useCallback((tourId: string) => {
    return Boolean(toursRef.current[tourId]);
  }, []);

  const resetAllTours = useCallback(() => {
    completionRevision.current += 1;
    resetAllTourState();
    setCompletedTours({});
    setActiveTour(null);
    setIsTourStateReady(true);
    setResetVersion((currentValue) => currentValue + 1);
  }, []);

  const contextValue = useMemo<OnboardingTourContextValue>(() => ({
    registerTour: registerTour,
    unregisterTour: unregisterTour,
    startTour: startTour,
    closeTour: closeTour,
    nextStep: nextStep,
    previousStep: previousStep,
    hasCompletedTour: hasCompletedTour,
    isTourRegistered: isTourRegistered,
    resetAllTours: resetAllTours,
    activeTourId: activeTourId,
    isTourStateReady: isTourStateReady,
    resetVersion: resetVersion,
  }), [
    activeTourId,
    closeTour,
    hasCompletedTour,
    isTourRegistered,
    isTourStateReady,
    nextStep,
    previousStep,
    registerTour,
    resetVersion,
    resetAllTours,
    startTour,
    unregisterTour,
  ]);

  const activeTourDefinition = activeTour
    ? toursRef.current[activeTour.tourId] ?? null
    : null;

  return (
    <ONBOARDING_TOUR_CONTEXT.Provider value={contextValue}>
      {children}
      {activeTourDefinition && activeTour ? (
        <Suspense fallback={null}>
          <OnboardingTourOverlay
            onClose={closeTour}
            onNext={nextStep}
            onPrevious={previousStep}
            stepIndex={activeTour.stepIndex}
            tour={activeTourDefinition}
          />
        </Suspense>
      ) : null}
    </ONBOARDING_TOUR_CONTEXT.Provider>
  );
}
