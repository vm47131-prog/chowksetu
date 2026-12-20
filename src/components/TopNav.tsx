"use client";

import { useEffect, useState, useCallback } from "react";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { Sun, Moon } from "lucide-react";
import type { HubsResponse, ResetResponse } from "@/components/ui-types";

const API_ERROR_MSG = (d: unknown) =>
  (d as { message?: string; error?: string })?.message ??
  (d as { message?: string; error?: string })?.error ??
  "Request failed";

const NAV_LINKS = [
  { href: "/", label: "Customer Chat" },
  { href: "/worker", label: "Worker Desk" },
  { href: "/admin", label: "Admin" },
];

type BackendBadgeKind = "memory" | "dynamodb" | "unconfigured" | "unknown";

export function TopNav() {
  const pathname = usePathname();
  const { theme: resolvedTheme, setTheme } = useTheme();
  const [backend, setBackend] = useState<BackendBadgeKind>("unknown");
  const [resetStatus, setResetStatus] = useState<{ kind: "idle" | "ok" | "err"; text: string }>({
    kind: "idle",
    text: "",
  });
  const [mounted, setMounted] = useState(false);

  const fetchBackend = useCallback(async () => {
    try {
      const res = await fetch("/api/hubs", { cache: "no-store" });
      if (!res.ok) {
        setBackend("unconfigured");
        return;
      }
      const data = (await res.json()) as HubsResponse;
      setBackend(data.backend_mode === "memory" ? "memory" : "dynamodb");
    } catch {
      setBackend("unconfigured");
    }
  }, []);

  useEffect(() => {
    fetchBackend();
  }, [fetchBackend]);

  useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted && resolvedTheme === "dark";

  const handleToggleTheme = () => {
    setTheme(resolvedTheme === "dark" ? "light" : "dark");
  };

  const handleReset = async () => {
    setResetStatus({ kind: "idle", text: "Resetting…" });
    try {
      const res = await fetch("/api/demo/reset", { method: "POST" });
      const data = (await res.json()) as ResetResponse;
      if (!res.ok) {
        setResetStatus({ kind: "err", text: API_ERROR_MSG(data) });
        return;
      }
      setResetStatus({
        kind: "ok",
        text: `Demo reset — ${data.hubs_count} hubs, ${data.workers_count} workers`,
      });
      window.dispatchEvent(new CustomEvent("chowksetu:reset"));
      setTimeout(() => setResetStatus({ kind: "idle", text: "" }), 2500);
      setBackend("memory");
    } catch {
      setResetStatus({ kind: "err", text: "Reset request failed" });
    }
  };

  const isMemory = backend === "memory";

  const themeLabel = mounted ? (isDark ? "Switch to light theme" : "Switch to dark theme") : "Toggle theme";

  const badgeClasses = {
    memory: "bg-stale-bg text-stale-fg",
    dynamodb: "bg-confirmed-bg text-confirmed-fg",
    unconfigured: "bg-conflict-bg text-conflict-fg",
    unknown: "bg-admin-card-muted text-admin-muted",
  };

  const badgeLabel = {
    memory: "Memory Demo",
    dynamodb: "AWS DynamoDB Live",
    unconfigured: "Backend Unconfigured",
    unknown: "Checking…",
  };

  return (
    <header className="sticky top-0 z-50 bg-admin-header-bg dark:bg-admin-header-bg backdrop-blur-md border-b border-admin-border dark:border-admin-border shadow-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between h-14">
          {/* Brand */}
          <a href="/" className="flex items-center gap-3 hover:opacity-80 transition-opacity">
            <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center">
              <svg width="20" height="20" viewBox="0 0 32 32" fill="none">
                <path d="M10 10h12v2H10zM10 14h8v2h-8z" fill="#ffffff" />
                <circle cx="22" cy="8" r="2" fill="#ffffff" opacity="0.9" />
                <circle cx="26" cy="14" r="1.5" fill="#ffffff" opacity="0.8" />
              </svg>
            </div>
            <div className="flex flex-col leading-tight">
              <div className="text-sm font-bold text-admin-ink dark:text-admin-ink tracking-tight">
                ChowkSetu
              </div>
              <div className="hidden sm:block text-xs text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                Common-Point Worker Desk
              </div>
            </div>
          </a>

          {/* Nav Links */}
          <nav className="hidden sm:flex items-center gap-1 bg-admin-card-muted dark:bg-admin-card-muted rounded-lg p-1 whitespace-nowrap">
            {NAV_LINKS.map((link) => {
              const active = pathname === link.href || (link.href === "/admin" && pathname === "/hub");
              const shortLabel = link.href === "/" ? "Chat" : link.href === "/worker" ? "Worker" : "Admin";
              return (
                <a
                  key={link.href}
                  href={link.href}
                  className={`px-3 py-1.5 rounded-md text-sm font-semibold transition-all whitespace-nowrap ${
                    active
                      ? "bg-admin-card dark:bg-admin-card text-primary shadow-sm"
                      : "text-admin-muted dark:text-admin-muted hover:text-admin-text dark:hover:text-admin-text hover:bg-admin-hover dark:hover:bg-admin-hover"
                  }`}
                >
                  <span className="sm:inline md:hidden">{shortLabel}</span>
                  <span className="hidden md:inline">{link.label}</span>
                </a>
              );
            })}
          </nav>

          {/* Right Actions */}
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Backend Badge */}
            <div className="hidden sm:flex items-center gap-2">
              <span className="text-xs text-admin-muted dark:text-admin-muted">Backend</span>
              <span
                className={`px-2 py-1 rounded-full text-xs font-bold uppercase tracking-wide ${badgeClasses[backend]}`}
              >
                {badgeLabel[backend]}
              </span>
            </div>

            {/* Reset Demo (Memory only) */}
            {isMemory && (
              <button
                type="button"
                onClick={handleReset}
                disabled={resetStatus.kind !== "idle"}
                className="px-3 py-1.5 rounded-lg bg-admin-card dark:bg-admin-card border border-admin-border dark:border-admin-border text-admin-text dark:text-admin-text text-xs font-semibold hover:bg-admin-hover dark:hover:bg-admin-hover disabled:opacity-50 transition-colors"
              >
                {resetStatus.kind === "idle" ? "Reset Demo" : "Resetting…"}
              </button>
            )}

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={handleToggleTheme}
              className="p-2 rounded-lg hover:bg-admin-hover dark:hover:bg-admin-hover transition-colors"
              aria-label={themeLabel}
              title={themeLabel}
            >
              {!mounted ? (
                <span className="block h-4 w-4" aria-hidden="true" />
              ) : isDark ? (
                <Sun size={18} className="text-admin-text dark:text-admin-text" />
              ) : (
                <Moon size={18} className="text-admin-text dark:text-admin-text" />
              )}
            </button>
          </div>
        </div>

        {/* Reset Status Message */}
        {resetStatus.text && (
          <div
            className={`pb-2 text-xs font-medium ${
              resetStatus.kind === "ok" ? "text-confirmed-fg" : "text-conflict-fg"
            }`}
          >
            {resetStatus.text}
          </div>
        )}
      </div>
    </header>
  );
}

