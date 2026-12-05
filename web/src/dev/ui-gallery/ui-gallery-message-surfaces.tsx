// INPUT: Local message fixtures and the current Gallery language.
// OUTPUT: Real user-message editor and message reading surfaces with observable local commands.
// POS: Development-only reading/editing fixture; no conversation command or resource request is dispatched.

import { useState } from "react";
import { MessageUserSection } from "@/features/conversation/shared/message/item/view/user/message-user-section";
import { useI18n } from "@/shared/i18n/i18n-context";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { UserMessage } from "@/types/conversation/message/entity";
import { galleryText } from "./ui-gallery-copy";
import { MessageReadingGallery } from "./ui-gallery-message-reading";

const MESSAGE: UserMessage = {
  message_id: "gallery-message", session_key: "gallery-session", agent_id: "observer", round_id: "gallery-round", role: "user",
  timestamp: 1788566400000, content: "Original message for editing.",
};

export function MessageSurfacesGallery() {
  const localization = useI18n();
  const [message, setMessage] = useState(MESSAGE);
  const [commands, setCommands] = useState<Array<{ round: string; content: string }>>([]);
  return (
    <section className="min-w-0 space-y-4 xl:col-span-2" data-gallery-message-surfaces>
      <h2 className={getUiTypographyClassName({ role: "pageTitle", tone: "strong" })}>
        {galleryText(localization.locale, "消息阅读与编辑真实视图", "Message reading and editing")}
      </h2>
      <div className="min-w-0 py-3" data-gallery-message-editor>
        <MessageUserSection compact={false} message={message} onEditUserMessage={(round, content) => {
          setCommands((current) => [...current, { round, content }]);
          setMessage((current) => ({ ...current, content }));
        }} />
      </div>
      <output className={getUiTypographyClassName({ role: "caption", tone: "soft" })} data-gallery-message-commands>{JSON.stringify(commands)}</output>
      <MessageReadingGallery />
      <div data-gallery-human-messages className="min-w-0 space-y-4">
        <MessageUserSection compact={false} message={{...MESSAGE, content: "My message"}} />
        <MessageUserSection compact={false} alignment="left" author={{name: "Other person"}}
          message={{...MESSAGE, message_id: "other", content: "Their message"}} />
      </div>
    </section>
  );
}
