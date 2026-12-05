// INPUT: 当前 URL、认证边界与按需加载的页面模块。
// OUTPUT: Nexus Web 的唯一产品路由树；认证前页面与 AppLayout 首次加载共用 PageFallback 占位。
// POS: App 路由组合层；不拥有页面业务、认证数据或加载图标 recipe。

import { lazy, Suspense, type ComponentType } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { AuthGuard } from "@/app/router/auth-guard";
import { OnboardingTourProvider } from "@/features/onboarding/tour/tour-provider";
import { APP_ROUTE_PATHS } from "@/shared/navigation/route-paths";

import { AuthenticatedAppSessionRoot, PageFallback } from "./router-helpers";

function lazyNamed<T extends Record<string, unknown>, K extends keyof T>(
  loader: () => Promise<T>,
  exportName: K,
) {
  return lazy(() => loader().then((m) => ({ default: m[exportName] as ComponentType })));
}

const AppLayout = lazyNamed(() => import("@/app/layout/app-layout"), "AppLayout");

// 懒加载页面组件 — 首次导航时按需加载
const LoginPage = lazyNamed(() => import("@/pages/login/login-page"), "LoginPage");
const SetupPage = lazyNamed(() => import("@/pages/setup/setup-page"), "SetupPage");
const JoinOrganizationPage = lazyNamed(() => import("@/pages/join-organization/join-organization-page"), "JoinOrganizationPage");
const ContactsPage = lazyNamed(() => import("@/pages/contacts/contacts-page"), "ContactsPage");
const ProjectsPage = lazyNamed(() => import("@/features/projects/list/projects-list-view"), "ProjectsListView");
const ProjectDetailPage = lazyNamed(() => import("@/pages/projects/project-detail-page"), "ProjectDetailPage");
const HomePage = lazyNamed(() => import("@/pages/home/home-page"), "HomePage");
const RoomPage = lazyNamed(() => import("@/pages/room/room-page"), "RoomPage");
const TeamPage = lazyNamed(() => import("@/pages/team/team-page"), "TeamPage");
const ScheduledTasksPage = lazyNamed(() => import("@/features/capability/scheduled/scheduled-tasks-directory"), "ScheduledTasksDirectory");
const ChannelsPage = lazyNamed(() => import("@/features/capability/channels/channels-directory"), "ChannelsDirectory");
const PairingsPage = lazyNamed(() => import("@/features/capability/channels/pairings-directory"), "PairingsDirectory");
const SkillsPage = lazyNamed(() => import("@/pages/skills/skills-page"), "SkillsPage");
const ConnectorsPage = lazyNamed(() => import("@/features/capability/connectors/connectors-directory"), "ConnectorsDirectory");
const WorkGraphDistillationsPage = lazyNamed(() => import("@/features/capability/workgraph-distillations/workgraph-distillations-directory"), "WorkGraphDistillationsDirectory");
const ConnectorOAuthCallbackPage = lazyNamed(() => import("@/pages/connectors/connector-oauth-callback-page"), "ConnectorOAuthCallbackPage");
const SettingsPage = lazyNamed(() => import("@/pages/settings/settings-page"), "SettingsPage");
const OperationsPage = lazyNamed(() => import("@/pages/operations/operations-page"), "OperationsPage");

export function AppRouter() {
  return (
    <BrowserRouter>
      <OnboardingTourProvider>
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route element={<Navigate replace to={APP_ROUTE_PATHS.home} />} path={APP_ROUTE_PATHS.root} />
            <Route element={<LoginPage />} path={APP_ROUTE_PATHS.login} />
            <Route element={<SetupPage />} path={APP_ROUTE_PATHS.setup} />
            <Route element={<JoinOrganizationPage />} path={APP_ROUTE_PATHS.joinOrganization} />

            <Route element={<AuthGuard />}>
              <Route element={<ConnectorOAuthCallbackPage />} path={APP_ROUTE_PATHS.connectorsOauthCallback} />

              <Route element={<AuthenticatedAppSessionRoot />}>
                {/* 有侧边栏的页面 — 共享 AppLayout，路由切换时侧边栏不重新挂载 */}
                <Route element={<AppLayout />}>
                  <Route element={<HomePage />} path={APP_ROUTE_PATHS.home} />
                  <Route element={<TeamPage />} path={APP_ROUTE_PATHS.team} />
                  <Route element={<RoomPage />} path={APP_ROUTE_PATHS.room} />
                  <Route element={<RoomPage />} path={APP_ROUTE_PATHS.roomConversation} />
                  <Route element={<RoomPage />} path={APP_ROUTE_PATHS.roomSession} />
                  <Route element={<Navigate replace to={APP_ROUTE_PATHS.home} />} path="/rooms" />
                  <Route element={<ContactsPage />} path={APP_ROUTE_PATHS.contacts} />
                  <Route element={<ProjectsPage />} path={APP_ROUTE_PATHS.projects} />
                  <Route element={<ProjectDetailPage />} path={APP_ROUTE_PATHS.projectDetail} />
                  <Route element={<Navigate replace to={APP_ROUTE_PATHS.skills} />} path={APP_ROUTE_PATHS.capability} />
                  <Route element={<SkillsPage />} path={APP_ROUTE_PATHS.skills} />
                  <Route element={<SkillsPage />} path={APP_ROUTE_PATHS.skillDetail} />
                  <Route element={<WorkGraphDistillationsPage />} path={APP_ROUTE_PATHS.workGraphDistillations} />
                  <Route element={<WorkGraphDistillationsPage />} path={APP_ROUTE_PATHS.workGraphDistillationDetail} />
                  <Route element={<ConnectorsPage />} path={APP_ROUTE_PATHS.connectors} />
                  <Route element={<ConnectorsPage />} path={APP_ROUTE_PATHS.connectorDetail} />
                  <Route element={<ScheduledTasksPage />} path={APP_ROUTE_PATHS.scheduledTasks} />
                  <Route element={<ChannelsPage />} path={APP_ROUTE_PATHS.channels} />
                  <Route element={<PairingsPage />} path={APP_ROUTE_PATHS.pairings} />
                  <Route element={<OperationsPage />} path={APP_ROUTE_PATHS.operations} />
                  <Route element={<OperationsPage />} path={APP_ROUTE_PATHS.adminMembers} />
                  <Route element={<SettingsPage />} path={APP_ROUTE_PATHS.settings} />
                </Route>
              </Route>
            </Route>

            <Route element={<Navigate replace to={APP_ROUTE_PATHS.home} />} path="*" />
          </Routes>
        </Suspense>
      </OnboardingTourProvider>
    </BrowserRouter>
  );
}
