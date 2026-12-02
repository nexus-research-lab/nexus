import { useRef } from "react";
import { Reply } from "lucide-react";
import { bootstrapPublicReactApp } from "@/bootstrap/root-bootstrap";
import { I18nProvider } from "@/shared/i18n/i18n-provider";
import { LOCALE_STORAGE_KEY } from "@/shared/i18n/messages";
import { THEME_STORAGE_KEY } from "@/shared/theme/theme-context";
import { ThemeProvider } from "@/shared/theme/theme-provider";
import { UiButton } from "@/shared/ui/button/button";
import { ComposerInputRow } from "@/features/conversation/shared/composer/components/composer-input-row";
import { ComposerQuoteBar } from "@/features/conversation/shared/composer/components/composer-quote-bar";
import { COMPOSER_SHELL_CLASS_NAME } from "@/features/conversation/shared/composer/composer-styles";

const theme = new URLSearchParams(location.search).get("theme") ?? "light";
localStorage.setItem(THEME_STORAGE_KEY, theme);
localStorage.setItem(LOCALE_STORAGE_KEY, "zh");
const noop = () => {};
const quote = "~/.nexus/users/__system__/workspace/nexus 11:36:04\n❯ pnpm test\n FAIL src/features/conversation/shared/composer/composer-panel.test.tsx > Composer picker scope";

function Shell() {
  const shell = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  return (
    <div ref={shell} className={COMPOSER_SHELL_CLASS_NAME}>
      <ComposerQuoteBar onClear={noop} quote={quote} />
      <ComposerInputRow
        composerShellRef={shell}
        textareaRef={ta}
        layout={{ paddingClassName: "px-3.5 pb-3 pt-1.5" }}
        input={{ disabled: false, onChange: noop, onCompositionEnd: noop, onCompositionStart: noop, onKeyDown: noop, onPaste: noop, placeholder: "输入消息…", value: "" }}
        mention={{ active: false, filter: "", items: [], segments: [{ text: "", mentioned: false }], onClose: noop, onSelect: noop }}
        slashCommand={{ active: false } as never}
      />
    </div>
  );
}

bootstrapPublicReactApp(() => (
  <ThemeProvider><I18nProvider>
    <div style={{ padding: 24, width: 640, background: "var(--background)", minHeight: "100vh" }}>
      <div className="mb-6 flex h-8 items-center justify-between border-b divider-subtle pl-3 pr-1.5 text-xs text-(--text-muted)">
        <span>zsh</span>
        <UiButton onClick={noop} size="xs" variant="ghost"><Reply aria-hidden="true" className="h-3.5 w-3.5" />发送最近输出</UiButton>
      </div>
      <Shell />
    </div>
  </I18nProvider></ThemeProvider>
));
