"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  BarChart3,
  ChevronsUpDown,
  FolderKanban,
  House,
  Layers,
  LogOut,
  Mail,
  Monitor,
  Moon,
  Plus,
  Search,
  Send,
  Settings,
  StickyNote,
  Sun,
  SunMoon,
  UserRound,
  Users,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { authClient } from "@/lib/auth-client";
import { DoplWordmark } from "@/components/icons/dopl-logo";
import { AgentAvatar, Avatar } from "@/components/ui/avatar";
import { Shortcut } from "@/components/ui/kbd";
import { Tooltip } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { THEME_PREFERENCES, parseThemePreference, type ThemePreference } from "@/lib/theme";
import { setThemePreference, useThemePreference } from "./theme";
import { Inbox as InboxIcon, MessagesSquare } from "lucide-react";
import { InboxNavBadge } from "@/features/inbox/nav-badge";
import { AgentNavBadge } from "@/features/agent/nav-badge";
import { MessagesNavDot } from "@/features/messages/nav-dot";
import { ProjectBadge } from "./project-badge";
import { openCommandPalette } from "./command-palette-events";

export interface SidebarProps {
  workspace: { slug: string; name: string };
  user: { id: string; name: string; email: string; image: string | null };
  projects: Array<{
    id: string;
    identifier: string;
    name: string;
    color: string | null;
    icon: string | null;
  }>;
  favorites: Array<{
    id: string;
    name: string;
    href: string;
    project: { identifier: string; name: string; color: string | null; icon: string | null } | null;
  }>;
  canCreateProject: boolean;
  /** Pending (not snoozed) requests per project the actor triages. */
  intakePending?: Record<string, number>;
  /** Guests (and anyone who asked for something) get "Requests". */
  showRequests?: boolean;
  showContacts?: boolean;
  showAnalytics?: boolean;
  showMail?: boolean;
  /** The AI teammate's page, under its own name and picture (Phase 8, D-133). */
  agent?: { name: string; image: string | null } | null;
  /** Team chat is for members; guests don't get Messages (Phase 4). */
  canChat?: boolean;
  onNavigate?: () => void;
}

function NavItem({
  href,
  icon,
  label,
  active,
  onNavigate,
  trailing,
}: {
  href: string;
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onNavigate?: () => void;
  trailing?: React.ReactNode;
}) {
  return (
    <Link
      href={href as never}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group flex h-7 items-center gap-2.5 rounded-control px-2.5 text-small font-medium text-fg-nav",
        "focus-ring transition-colors duration-[var(--dur-fast)] ease-out",
        "[&_svg]:size-4 [&_svg]:shrink-0",
        // "You are here" is a solid near-black row (D-149); its icon and muted counts follow.
        active
          ? "bg-nav-active text-on-nav-active [&_.text-fg-muted]:text-on-nav-active/75 [&_[data-project-icon]]:text-on-nav-active [&_svg]:text-on-nav-active"
          : "hover:bg-sidebar-hover [&_svg]:text-icon-strong",
      )}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </Link>
  );
}

/** Logo and name: as large as the header allows, with little padding (D-134). */
export function SidebarBrand() {
  return (
    <div className="flex h-11 items-center px-1">
      <DoplWordmark size="sidebar" />
    </div>
  );
}

function SectionLabel({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="mt-3 mb-0.5 flex h-6 items-center justify-between px-2.5">
      <span className="text-caption font-medium text-fg-muted">{children}</span>
      {action}
    </div>
  );
}

function SubItem({
  href,
  label,
  active,
  onNavigate,
  count,
}: {
  href: string;
  label: string;
  active: boolean;
  onNavigate?: () => void;
  count?: number;
}) {
  return (
    <Link
      href={href as never}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "ml-[26px] flex h-6 items-center gap-2 rounded-control px-2.5 text-small text-fg-secondary focus-ring",
        active ? "bg-nav-active font-medium text-on-nav-active" : "hover:bg-sidebar-hover",
      )}
    >
      <span className="flex-1 truncate">{label}</span>
      {count ? (
        <span className="rounded-full bg-lavender-100 px-1.5 text-caption font-medium text-lavender-800 tabular">
          {count}
        </span>
      ) : null}
    </Link>
  );
}

export function Sidebar({
  workspace,
  user,
  projects,
  favorites,
  canCreateProject,
  intakePending = {},
  showRequests = false,
  showContacts = false,
  showAnalytics = false,
  showMail = false,
  agent = null,
  canChat = false,
  onNavigate,
}: SidebarProps) {
  const t = useTranslations("shell");
  const tInbox = useTranslations("inbox");
  const tMessages = useTranslations("messages");
  const tNotes = useTranslations("notes");
  const pathname = usePathname();
  const router = useRouter();
  const base = `/${workspace.slug}`;
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <nav aria-label={workspace.name} className="flex h-full flex-col px-3 pt-3 pb-3">
      <SidebarBrand />

      <button
        type="button"
        onClick={openCommandPalette}
        className={cn(
          "mt-3 flex h-8 w-full items-center gap-2 rounded-control border border-border-field bg-surface px-2.5 text-left text-small text-fg-placeholder shadow-xs",
          "focus-ring transition-colors duration-[var(--dur-fast)] hover:border-neutral-300",
        )}
      >
        <Search className="size-4 text-icon" aria-hidden />
        <span className="flex-1">{t("search")}</span>
        <Shortcut keys="mod+k" />
      </button>

      <div className="mt-3 flex flex-col gap-0.5">
        <NavItem
          href={`${base}/home`}
          icon={<House />}
          label={t("home")}
          active={isActive(`${base}/home`)}
          onNavigate={onNavigate}
        />
        <NavItem
          href={`${base}/inbox`}
          icon={<InboxIcon />}
          label={tInbox("nav")}
          active={isActive(`${base}/inbox`)}
          onNavigate={onNavigate}
          trailing={<InboxNavBadge ws={workspace.slug} />}
        />
        {canChat ? (
          <NavItem
            href={`${base}/messages`}
            icon={<MessagesSquare />}
            label={tMessages("nav")}
            active={isActive(`${base}/messages`)}
            onNavigate={onNavigate}
            trailing={<MessagesNavDot ws={workspace.slug} />}
          />
        ) : null}
        {agent ? (
          <NavItem
            href={`${base}/agent`}
            icon={
              // 20 px avatar in a 16 px icon slot, so the label lines up with the rest.
              <AgentAvatar size="xs" name={agent.name} image={agent.image} className="-mx-0.5" />
            }
            label={agent.name}
            active={isActive(`${base}/agent`)}
            onNavigate={onNavigate}
            trailing={<AgentNavBadge ws={workspace.slug} />}
          />
        ) : null}
        {showMail ? (
          <NavItem
            href={`${base}/mail`}
            icon={<Mail />}
            label={t("mail")}
            active={isActive(`${base}/mail`)}
            onNavigate={onNavigate}
          />
        ) : null}
        <NavItem
          href={`${base}/notes`}
          icon={<StickyNote />}
          label={tNotes("title")}
          active={isActive(`${base}/notes`)}
          onNavigate={onNavigate}
        />
        <NavItem
          href={`${base}/projects`}
          icon={<FolderKanban />}
          label={t("allProjects")}
          active={pathname === `${base}/projects`}
          onNavigate={onNavigate}
        />
        <NavItem
          href={`${base}/views`}
          icon={<Layers />}
          label={t("views")}
          active={isActive(`${base}/views`)}
          onNavigate={onNavigate}
        />
        {showAnalytics ? (
          <NavItem
            href={`${base}/analytics`}
            icon={<BarChart3 />}
            label={t("analytics")}
            active={isActive(`${base}/analytics`)}
            onNavigate={onNavigate}
          />
        ) : null}
        {showRequests ? (
          <NavItem
            href={`${base}/requests`}
            icon={<Send />}
            label={t("requests")}
            active={isActive(`${base}/requests`)}
            onNavigate={onNavigate}
          />
        ) : null}
      </div>

      {favorites.length > 0 ? (
        <>
          <SectionLabel>{t("favorites")}</SectionLabel>
          <div className="flex flex-col gap-0.5" data-testid="sidebar-favorites">
            {favorites.map((f) => (
              <NavItem
                key={f.id}
                href={f.href}
                icon={
                  f.project ? (
                    <span className="relative">
                      <Layers />
                      <span className="absolute -right-1 -bottom-1">
                        <ProjectBadge icon={f.project.icon} color={f.project.color} size={11} />
                      </span>
                    </span>
                  ) : (
                    <Layers />
                  )
                }
                label={f.name}
                active={pathname === f.href}
                onNavigate={onNavigate}
              />
            ))}
          </div>
        </>
      ) : null}

      <SectionLabel
        action={
          canCreateProject ? (
            <Tooltip content={t("newProject")}>
              <button
                type="button"
                aria-label={t("newProject")}
                onClick={() => router.push(`${base}/projects?new=true` as never)}
                className="inline-flex size-6 items-center justify-center rounded-[7px] text-icon focus-ring hover:bg-sidebar-hover hover:text-fg"
              >
                <Plus className="size-4" />
              </button>
            </Tooltip>
          ) : null
        }
      >
        {t("projects")}
      </SectionLabel>
      <div className="-mx-1 flex min-h-0 flex-1 scrollbar-thin flex-col gap-0.5 overflow-y-auto px-1">
        {projects.length === 0 ? (
          <p className="px-2.5 py-1.5 text-small text-fg-muted">{t("noProjects")}</p>
        ) : (
          projects.map((p) => {
            const href = `${base}/p/${p.identifier}`;
            const open = isActive(href);
            // Pending requests show on the row itself; once the project is open
            // its Intake sub-item carries the count instead.
            const pending = open ? 0 : (intakePending[p.id] ?? 0);
            return (
              <div key={p.id} className="flex flex-col gap-0.5">
                <NavItem
                  href={`${href}/items`}
                  icon={<ProjectBadge icon={p.icon} color={p.color} size={16} />}
                  label={p.name}
                  active={isActive(`${href}/items`)}
                  onNavigate={onNavigate}
                  trailing={
                    <>
                      <span className="text-caption font-medium text-fg-muted tabular opacity-0 transition-opacity group-hover:opacity-100">
                        {p.identifier}
                      </span>
                      {pending ? (
                        <span
                          className="rounded-full bg-lavender-100 px-1.5 text-caption font-medium text-lavender-800 tabular"
                          aria-label={t("intakePending", { count: pending })}
                          title={t("intakePending", { count: pending })}
                          data-testid="sidebar-intake-count"
                        >
                          {pending}
                        </span>
                      ) : null}
                    </>
                  }
                />
                {open ? (
                  <SubItem
                    href={`${href}/views`}
                    label={t("projectViews")}
                    active={isActive(`${href}/views`)}
                    onNavigate={onNavigate}
                  />
                ) : null}
                {open && showAnalytics ? (
                  <SubItem
                    href={`${href}/analytics`}
                    label={t("projectAnalytics")}
                    active={isActive(`${href}/analytics`)}
                    onNavigate={onNavigate}
                  />
                ) : null}
                {open && p.id in intakePending ? (
                  <SubItem
                    href={`${href}/intake`}
                    label={t("intake")}
                    active={isActive(`${href}/intake`)}
                    onNavigate={onNavigate}
                    count={intakePending[p.id]}
                  />
                ) : null}
              </div>
            );
          })
        )}
      </div>

      <div className="mt-2 flex flex-col gap-0.5 border-t border-border pt-2">
        <NavItem
          href={`${base}/settings`}
          icon={<Settings />}
          label={t("settings")}
          active={isActive(`${base}/settings`)}
          onNavigate={onNavigate}
        />
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="mt-1 flex h-10 w-full items-center gap-2.5 rounded-control px-2 text-left focus-ring transition-colors hover:bg-sidebar-hover"
          >
            <Avatar user={user} size="md" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-body font-medium text-fg">{user.name}</span>
              <span className="block truncate text-caption text-fg-muted">{workspace.name}</span>
            </span>
            <ChevronsUpDown className="size-4 text-icon" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="start"
          className="w-[var(--radix-dropdown-menu-trigger-width)]"
        >
          <DropdownMenuLabel className="truncate">{user.email}</DropdownMenuLabel>
          <DropdownMenuItem
            onSelect={() => {
              onNavigate?.();
              router.push(`${base}/settings/account` as never);
            }}
          >
            <UserRound />
            {t("account")}
          </DropdownMenuItem>
          {showContacts ? (
            <DropdownMenuItem
              onSelect={() => {
                onNavigate?.();
                router.push(`${base}/contacts` as never);
              }}
            >
              <Users />
              {t("contacts")}
            </DropdownMenuItem>
          ) : null}
          <ThemeMenu />
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={async () => {
              await authClient.signOut();
              router.push("/sign-in");
              router.refresh();
            }}
          >
            <LogOut />
            {t("signOut")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
  );
}

const THEME_ICONS: Record<ThemePreference, React.ReactNode> = {
  light: <Sun />,
  dark: <Moon />,
  system: <Monitor />,
};

/** Light / dark / system (D-147), remembered per browser. */
function ThemeMenu() {
  const t = useTranslations("shell.theme");
  const preference = useThemePreference();
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <SunMoon />
        {t("label")}
        <span className="ml-auto text-caption text-fg-muted">{t(preference)}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-[160px]">
        <DropdownMenuRadioGroup
          value={preference}
          onValueChange={(v) => setThemePreference(parseThemePreference(v))}
        >
          {THEME_PREFERENCES.map((option) => (
            <DropdownMenuRadioItem key={option} value={option}>
              {THEME_ICONS[option]}
              {t(option)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
