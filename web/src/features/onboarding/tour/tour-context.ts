"use client";

import { createContext } from "react";

import type { OnboardingTourContextValue } from "@/features/onboarding/tour/tour-contract";

export const ONBOARDING_TOUR_CONTEXT = createContext<OnboardingTourContextValue | null>(null);
