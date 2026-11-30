// INPUT: 设置子域对一次 CAS 写入的结果判断。
// OUTPUT: 成功说明或失败/待确认的标题与影响说明，两类字段互斥。
// POS: Preferences 与 Echo 恢复提示共用的纯反馈合同；不包含动作资格或对账规则。

export type SettingsReliabilityFeedback =
  | {
    impact: string;
    message?: never;
    title: string;
    tone: "error" | "warning";
  }
  | {
    impact?: never;
    message: string;
    title: string;
    tone: "success";
  };
