import { ReactNode } from "react";

import { AuthProvider } from "@/app/auth/auth-provider";
import { setDesktopTheme } from "@/lib/desktop-bridge";
import { I18nProvider } from "@/shared/i18n/i18n-provider";
import { ThemeProvider } from "@/shared/theme/theme-provider";

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider onVisualThemeChange={setDesktopTheme}>
      <I18nProvider>
        <AuthProvider>{children}</AuthProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}
