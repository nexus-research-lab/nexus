/**
 * INPUT: 「转为项目」来源对话的 session key（普通新建时为空）与草稿到达后的写入回调。
 * OUTPUT: 目标草拟状态（idle / loading / ready / failed）；草稿只交给回调一次，弹窗关闭后迟到的结果丢弃。
 * POS: 新建弹窗里的目标预填资源；失败不阻塞创建，用户手动填写。
 */
import { useEffect, useRef, useState } from "react";

import { draftProjectGoalApi } from "@/lib/api/project/project-api";

export type ProjectGoalDraftStatus = "idle" | "loading" | "ready" | "failed";

export function useProjectGoalDraft(
  sourceSessionKey: string | undefined,
  onDraft: (goal: string) => void,
): ProjectGoalDraftStatus {
  const [status, setStatus] = useState<ProjectGoalDraftStatus>(sourceSessionKey ? "loading" : "idle");
  const onDraftRef = useRef(onDraft);
  onDraftRef.current = onDraft;

  useEffect(() => {
    if (!sourceSessionKey) return;
    let active = true;
    setStatus("loading");
    draftProjectGoalApi(sourceSessionKey)
      .then((goal) => {
        if (!active) return;
        onDraftRef.current(goal);
        setStatus("ready");
      })
      .catch(() => {
        if (active) setStatus("failed");
      });
    return () => {
      active = false;
    };
  }, [sourceSessionKey]);

  return status;
}
