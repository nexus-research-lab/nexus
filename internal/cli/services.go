package cli

import (
	"context"
	"errors"
	"log/slog"
	"sync"

	"github.com/nexus-research-lab/nexus/internal/app"
	"github.com/nexus-research-lab/nexus/internal/config"

	"github.com/spf13/cobra"
)

// cliServiceProvider 按命令域延迟创建服务，避免 nexusctl help 等命令启动全量后端依赖。
type cliServiceProvider struct {
	cfg config.Config

	mu     sync.Mutex
	logger *slog.Logger

	app     *app.AppServices
	appErr  error
	appDone bool
}

func newCLIServiceProvider(cfg config.Config) *cliServiceProvider {
	return &cliServiceProvider{cfg: cfg}
}

func (p *cliServiceProvider) SetLogger(logger *slog.Logger) {
	p.mu.Lock()
	defer p.mu.Unlock()

	p.logger = logger
	if p.app != nil {
		bindServiceLogger(p.app, logger)
	}
}

func (p *cliServiceProvider) AppServices() (*app.AppServices, error) {
	p.mu.Lock()
	defer p.mu.Unlock()

	if p.appDone {
		return p.app, p.appErr
	}
	p.appDone = true
	p.app, p.appErr = app.NewAppServices(p.cfg, p.logger)
	return p.app, p.appErr
}

// Close 释放 provider 在本次 CLI 执行中延迟创建的全部资源。
func (p *cliServiceProvider) Close(ctx context.Context) error {
	if p == nil {
		return nil
	}
	p.mu.Lock()
	app := p.app
	p.app = nil
	p.mu.Unlock()

	var closeErrors []error
	if app != nil {
		closeErrors = append(closeErrors, app.Close(ctx))
	}
	return errors.Join(closeErrors...)
}

// actionCmd 构造绑定 AppServices 的 CLI 子命令，统一拉起服务并输出标准 JSON 载荷。
func actionCmd(
	services *cliServiceProvider,
	domain, action, use, short string,
	args cobra.PositionalArgs,
	key string,
	run func(cmd *cobra.Command, appServices *app.AppServices, args []string) (any, error),
) *cobra.Command {
	return &cobra.Command{
		Use:   use,
		Short: short,
		Args:  args,
		RunE: func(cmd *cobra.Command, positional []string) error {
			appServices, err := services.AppServices()
			if err != nil {
				return err
			}
			value, err := run(cmd, appServices, positional)
			if err != nil {
				return err
			}
			return emitJSON(map[string]any{
				"domain": domain,
				"action": action,
				key:      value,
			})
		},
	}
}

func itemCmd(
	services *cliServiceProvider,
	domain, action, use, short string,
	args cobra.PositionalArgs,
	run func(cmd *cobra.Command, appServices *app.AppServices, args []string) (any, error),
) *cobra.Command {
	return actionCmd(services, domain, action, use, short, args, "item", run)
}

func itemsCmd(
	services *cliServiceProvider,
	domain, action, use, short string,
	args cobra.PositionalArgs,
	run func(cmd *cobra.Command, appServices *app.AppServices, args []string) (any, error),
) *cobra.Command {
	return actionCmd(services, domain, action, use, short, args, "items", run)
}

func successCmd(
	services *cliServiceProvider,
	domain, action, use, short string,
	args cobra.PositionalArgs,
	run func(cmd *cobra.Command, appServices *app.AppServices, args []string) error,
) *cobra.Command {
	return actionCmd(services, domain, action, use, short, args, "item", func(cmd *cobra.Command, appServices *app.AppServices, positional []string) (any, error) {
		if err := run(cmd, appServices, positional); err != nil {
			return nil, err
		}
		return map[string]any{"success": true}, nil
	})
}

func markFlagsRequired(command *cobra.Command, names ...string) {
	for _, name := range names {
		_ = command.MarkFlagRequired(name)
	}
}
