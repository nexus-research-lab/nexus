package cli

import (
	"strings"

	"github.com/nexus-research-lab/nexus/internal/app"
	automationdomain "github.com/nexus-research-lab/nexus/internal/automation/types"

	"github.com/spf13/cobra"
)

func addScheduledTaskOperationsCommands(command *cobra.Command, services *cliServiceProvider) {
	var runLimit, eventLimit int
	inspectCmd := itemCmd(services, "automation.task", "inspect", "inspect [job_id]", "读取任务状态、健康摘要、最近运行和审计", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Automation.GetTaskStatus(cmd.Context(), args[0], runLimit, eventLimit)
		},
	)
	inspectCmd.Flags().IntVar(&runLimit, "run-limit", 10, "recent run limit")
	inspectCmd.Flags().IntVar(&eventLimit, "event-limit", 10, "recent event limit")

	var eventsLimit int
	eventsCmd := itemsCmd(services, "automation.task", "events", "events [job_id]", "读取任务管理审计事件", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Automation.ListTaskEvents(cmd.Context(), args[0], eventsLimit)
		},
	)
	eventsCmd.Flags().IntVar(&eventsLimit, "limit", 20, "event limit")

	var reportInput automationdomain.ScheduledTaskDailyReportInput
	reportCmd := itemCmd(services, "automation.task", "report", "report", "按日期汇总定时任务执行和投递状态", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Automation.GetDailyReport(cmd.Context(), reportInput)
		},
	)
	reportCmd.Flags().StringVar(&reportInput.Date, "date", "", "report date in YYYY-MM-DD")
	reportCmd.Flags().StringVar(&reportInput.Timezone, "timezone", "Asia/Shanghai", "report timezone")
	reportCmd.Flags().StringVar(&reportInput.AgentID, "agent-id", "", "agent id")
	reportCmd.Flags().StringVar(&reportInput.JobID, "job-id", "", "job id")

	var recoverRunID string
	recoverCmd := itemCmd(services, "automation.task", "recover", "recover [job_id]", "释放卡住的任务运行占用并取消未完成 run", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Automation.RecoverTaskRunningRun(cmd.Context(), args[0], recoverRunID)
		},
	)
	recoverCmd.Flags().StringVar(&recoverRunID, "run-id", "", "expected running run id")

	retryDeliveryCmd := itemCmd(services, "automation.task", "retry_delivery", "retry-delivery [job_id] [run_id]", "只重试某次 run 的结果投递，不重新执行任务", exactArgs(2),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Automation.RetryRunDelivery(cmd.Context(), args[0], args[1])
		},
	)

	enableCmd := itemCmd(services, "automation.task", "enable", "enable [job_id]", "启用定时任务", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Automation.UpdateTaskStatus(cmd.Context(), args[0], true)
		},
	)

	var cancelActiveRun bool
	var disableRunID string
	disableCmd := itemCmd(services, "automation.task", "disable", "disable [job_id]", "停用定时任务，可选择取消当前 active run", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			item, err := apps.Automation.UpdateTaskStatus(cmd.Context(), args[0], false)
			if err != nil {
				return nil, err
			}
			if cancelActiveRun {
				expectedRunID := strings.TrimSpace(disableRunID)
				if expectedRunID == "" {
					expectedRunID = strings.TrimSpace(item.RunningRunID)
				}
				if expectedRunID != "" {
					return apps.Automation.RecoverTaskRunningRun(cmd.Context(), args[0], expectedRunID)
				}
			}
			return item, nil
		},
	)
	disableCmd.Flags().BoolVar(&cancelActiveRun, "cancel-active-run", false, "cancel active running run after disabling")
	disableCmd.Flags().StringVar(&disableRunID, "run-id", "", "expected running run id")

	command.AddCommand(inspectCmd, eventsCmd, reportCmd, recoverCmd, retryDeliveryCmd, enableCmd, disableCmd)
}
