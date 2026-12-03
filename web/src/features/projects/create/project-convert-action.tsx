/**
 * INPUT: 主窗口当前对话的 session key。
 * OUTPUT: 主窗口头部的「转为项目」按钮与对应的新建弹窗；创建后跳到新项目。
 * POS: 主窗口到 Project 的唯一入口；原对话不迁移消息、不改 inbox，只用来草拟目标。
 */
import { FolderInput } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useI18n } from "@/shared/i18n/i18n-context";
import { AppRouteBuilders } from "@/shared/navigation/route-paths";
import { UiIconButton } from "@/shared/ui/button/button";

import { ProjectCreateDialog } from "./project-create-dialog";

export function ProjectConvertAction({ sessionKey }: { sessionKey: string }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  return (
    <>
      <UiIconButton
        aria-label={t("project.convert")}
        onClick={() => setOpen(true)}
        size="sm"
        tooltip={t("project.convert")}
        variant="ghost"
      >
        <FolderInput aria-hidden="true" className="h-4 w-4" />
      </UiIconButton>
      <ProjectCreateDialog
        onClose={() => setOpen(false)}
        onCreated={(project) => {
          setOpen(false);
          navigate(AppRouteBuilders.projectDetail(project.project_id));
        }}
        open={open}
        sourceSessionKey={sessionKey}
      />
    </>
  );
}
