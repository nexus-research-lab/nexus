package cli

import (
	"github.com/nexus-research-lab/nexus/internal/app"
	automationdomain "github.com/nexus-research-lab/nexus/internal/automation/types"
	automationsvc "github.com/nexus-research-lab/nexus/internal/service/automation"

	"github.com/spf13/cobra"
)

func newAutomationCommand(services *cliServiceProvider) *cobra.Command {
	command := &cobra.Command{Use: "automation", Short: "automation 领域命令"}
	command.AddCommand(newScheduledTaskCommand(services))
	return command
}

func newScheduledTaskCommand(services *cliServiceProvider) *cobra.Command {
	command := &cobra.Command{Use: "task", Short: "scheduled task 命令"}
	command.AddCommand(
		newScheduledTaskListCommand(services),
		newScheduledTaskCreateCommand(services),
		newScheduledTaskUpdateCommand(services),
		itemCmd(services, "automation.task", "delete", "delete [job_id]", "删除定时任务", exactArgs(1),
			func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
				return apps.Automation.DeleteTask(cmd.Context(), args[0])
			},
		),
		itemCmd(services, "automation.task", "run", "run [job_id]", "立即运行定时任务", exactArgs(1),
			func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
				return apps.Automation.RunTaskNow(cmd.Context(), args[0])
			},
		),
		itemsCmd(services, "automation.task", "runs", "runs [job_id]", "读取任务运行历史", exactArgs(1),
			func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
				return apps.Automation.ListTaskRuns(cmd.Context(), args[0])
			},
		),
		newScheduledTaskStatusCommand(services),
	)
	addScheduledTaskOperationsCommands(command, services)
	return command
}

func newScheduledTaskListCommand(services *cliServiceProvider) *cobra.Command {
	var agentID string
	command := itemsCmd(services, "automation.task", "list", "list", "列出定时任务", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Automation.ListTasks(cmd.Context(), agentID)
		},
	)
	command.Flags().StringVar(&agentID, "agent-id", "", "agent id")
	return command
}

type scheduledTaskScheduleFlags struct {
	kind            string
	runAt           string
	intervalSeconds int
	cronExpression  string
	timezone        string
}

func (f *scheduledTaskScheduleFlags) bind(command *cobra.Command, defaultKind string) {
	command.Flags().StringVar(&f.kind, "schedule-kind", defaultKind, "every|cron|at")
	command.Flags().StringVar(&f.runAt, "run-at", "", "run at")
	command.Flags().IntVar(&f.intervalSeconds, "interval-seconds", 0, "interval seconds")
	command.Flags().StringVar(&f.cronExpression, "cron-expression", "", "cron expression")
	command.Flags().StringVar(&f.timezone, "timezone", "Asia/Shanghai", "timezone")
}

func (f scheduledTaskScheduleFlags) value() automationdomain.Schedule {
	schedule := automationdomain.Schedule{Kind: f.kind, Timezone: f.timezone}
	if f.runAt != "" {
		schedule.RunAt = stringRef(f.runAt)
	}
	if f.intervalSeconds > 0 {
		schedule.IntervalSeconds = intRef(f.intervalSeconds)
	}
	if f.cronExpression != "" {
		schedule.CronExpression = stringRef(f.cronExpression)
	}
	return schedule
}

type scheduledTaskTargetFlags struct {
	kind            string
	boundSessionKey string
	namedSessionKey string
}

func (f *scheduledTaskTargetFlags) bind(command *cobra.Command, defaultKind string) {
	command.Flags().StringVar(&f.kind, "target-kind", defaultKind, "isolated|main|bound|named")
	command.Flags().StringVar(&f.boundSessionKey, "bound-session-key", "", "bound session key")
	command.Flags().StringVar(&f.namedSessionKey, "named-session-key", "", "named session key")
}

func (f scheduledTaskTargetFlags) value() automationdomain.SessionTarget {
	return automationdomain.SessionTarget{
		Kind:            f.kind,
		BoundSessionKey: f.boundSessionKey,
		NamedSessionKey: f.namedSessionKey,
	}
}

type scheduledTaskCreateFlags struct {
	name          string
	agentID       string
	instruction   string
	schedule      scheduledTaskScheduleFlags
	target        scheduledTaskTargetFlags
	delivery      scheduledTaskDeliveryFlags
	overlapPolicy string
	enabled       bool
}

func newScheduledTaskCreateCommand(services *cliServiceProvider) *cobra.Command {
	flags := &scheduledTaskCreateFlags{}
	command := itemCmd(services, "automation.task", "create", "create", "创建定时任务", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Automation.CreateTask(cmd.Context(), flags.payload())
		},
	)
	flags.bind(command)
	return command
}

func (f *scheduledTaskCreateFlags) bind(command *cobra.Command) {
	command.Flags().StringVar(&f.name, "name", "", "task name")
	command.Flags().StringVar(&f.agentID, "agent-id", "", "agent id")
	command.Flags().StringVar(&f.instruction, "instruction", "", "task instruction")
	f.schedule.bind(command, automationdomain.ScheduleKindEvery)
	f.target.bind(command, automationdomain.SessionTargetIsolated)
	bindScheduledTaskDeliveryFlags(command, &f.delivery, automationdomain.DeliveryModeNone)
	command.Flags().StringVar(&f.overlapPolicy, "overlap-policy", automationdomain.OverlapPolicySkip, "skip|allow")
	command.Flags().BoolVar(&f.enabled, "enabled", true, "enabled")
	markFlagsRequired(command, "name", "agent-id", "instruction")
}

func (f scheduledTaskCreateFlags) payload() automationdomain.CreateJobInput {
	return automationdomain.CreateJobInput{
		Name:          f.name,
		AgentID:       f.agentID,
		Instruction:   f.instruction,
		Schedule:      f.schedule.value(),
		SessionTarget: f.target.value(),
		Delivery:      f.delivery.target(),
		Source:        automationdomain.Source{Kind: automationdomain.SourceKindCLI},
		OverlapPolicy: f.overlapPolicy,
		Enabled:       f.enabled,
	}
}

type scheduledTaskUpdateFlags struct {
	name          string
	instruction   string
	schedule      scheduledTaskScheduleFlags
	target        scheduledTaskTargetFlags
	delivery      scheduledTaskDeliveryFlags
	overlapPolicy string
	enabled       bool
}

func newScheduledTaskUpdateCommand(services *cliServiceProvider) *cobra.Command {
	flags := &scheduledTaskUpdateFlags{}
	command := itemCmd(services, "automation.task", "update", "update [job_id]", "更新定时任务", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			current, err := flags.currentTaskForDelivery(cmd, apps.Automation, args[0])
			if err != nil {
				return nil, err
			}
			return apps.Automation.UpdateTask(cmd.Context(), args[0], flags.payload(cmd, current))
		},
	)
	flags.bind(command)
	return command
}

func (f *scheduledTaskUpdateFlags) bind(command *cobra.Command) {
	command.Flags().StringVar(&f.name, "name", "", "task name")
	command.Flags().StringVar(&f.instruction, "instruction", "", "task instruction")
	f.schedule.bind(command, "")
	f.target.bind(command, "")
	bindScheduledTaskDeliveryFlags(command, &f.delivery, "")
	command.Flags().StringVar(&f.overlapPolicy, "overlap-policy", "", "skip|allow")
	command.Flags().BoolVar(&f.enabled, "enabled", false, "enabled")
}

func (f scheduledTaskUpdateFlags) currentTaskForDelivery(command *cobra.Command, service *automationsvc.Service, jobID string) (*automationdomain.ScheduledTask, error) {
	if !f.delivery.changed(command) {
		return nil, nil
	}
	current, err := service.GetTask(command.Context(), jobID)
	if err != nil || current != nil {
		return current, err
	}
	return nil, automationdomain.ErrJobNotFound
}

func (f scheduledTaskUpdateFlags) payload(command *cobra.Command, current *automationdomain.ScheduledTask) automationdomain.UpdateJobInput {
	payload := automationdomain.UpdateJobInput{}
	applyOptionalString(&payload.Name, f.name)
	applyOptionalString(&payload.Instruction, f.instruction)
	applyOptionalString(&payload.OverlapPolicy, f.overlapPolicy)
	if f.schedule.kind != "" {
		schedule := f.schedule.value()
		payload.Schedule = &schedule
	}
	if f.target.kind != "" {
		target := f.target.value()
		payload.SessionTarget = &target
	}
	if current != nil {
		delivery := current.Delivery
		f.delivery.apply(command, &delivery)
		payload.Delivery = &delivery
		source := automationdomain.Source{Kind: automationdomain.SourceKindCLI}
		payload.Source = &source
	}
	if command.Flags().Changed("enabled") {
		payload.Enabled = &f.enabled
	}
	return payload
}

func applyOptionalString(target **string, value string) {
	if value != "" {
		*target = stringRef(value)
	}
}

func newScheduledTaskStatusCommand(services *cliServiceProvider) *cobra.Command {
	var enabled bool
	command := itemCmd(services, "automation.task", "status", "status [job_id]", "切换任务启停状态", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Automation.UpdateTaskStatus(cmd.Context(), args[0], enabled)
		},
	)
	command.Flags().BoolVar(&enabled, "enabled", true, "enabled")
	return command
}

func stringRef(value string) *string {
	result := value
	return &result
}

func intRef(value int) *int {
	result := value
	return &result
}
