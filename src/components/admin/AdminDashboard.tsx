"use client";

import { useCallback, useEffect, useState } from "react";
import {
  RefreshCw,
  Users,
  Calendar,
  AlertTriangle,
  IndianRupee,
  Copy,
  CheckCircle2,
  Clock,
  MapPin,
} from "lucide-react";
import type { HubOpsResponse } from "@/components/ui-types";

const API_ERROR_MSG = (d: unknown) =>
  (d as { message?: string; error?: string })?.message ??
  (d as { message?: string; error?: string })?.error ??
  "Request failed";

type TabView = "bookings" | "workers" | "audit";

export default function AdminDashboard() {
  const [data, setData] = useState<HubOpsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabView>("bookings");
  const [hubFilter, setHubFilter] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const fetchOps = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/hub/ops", { cache: "no-store" });
      if (!res.ok) {
        const d = await res.json();
        setError(API_ERROR_MSG(d));
        setLoading(false);
        return;
      }
      const ops = (await res.json()) as HubOpsResponse;
      setData(ops);
    } catch {
      setError("Network error while loading dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOps();
  }, [fetchOps]);

  useEffect(() => {
    const handleReset = () => {
      fetchOps();
      setResetMessage(null);
    };
    window.addEventListener("chowksetu:reset", handleReset);
    return () => window.removeEventListener("chowksetu:reset", handleReset);
  }, [fetchOps]);

  const handleReset = async () => {
    setResetLoading(true);
    setResetMessage(null);
    try {
      const res = await fetch("/api/demo/reset", { method: "POST" });
      const result = await res.json();
      if (!res.ok) {
        setResetMessage(`Error: ${API_ERROR_MSG(result)}`);
        setResetLoading(false);
        return;
      }
      setResetMessage(`Demo reset: ${result.hubs_count} hubs, ${result.workers_count} workers`);
      window.dispatchEvent(new CustomEvent("chowksetu:reset"));
      setTimeout(() => setResetMessage(null), 3000);
    } catch {
      setResetMessage("Reset request failed");
    } finally {
      setResetLoading(false);
    }
  };

  const handleCopyWhatsApp = async (draft: string, bookingId: string) => {
    try {
      await navigator.clipboard.writeText(draft);
      setCopiedId(bookingId);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard API failed
    }
  };

  if (error) {
    return (
      <div className="rounded-lg bg-conflict-bg border border-conflict-fg/20 p-4 text-conflict-fg">
        {error}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center h-64">
        <RefreshCw className="animate-spin text-admin-muted" size={32} />
      </div>
    );
  }

  const isMemory = data.backend_mode === "memory";

  // KPI Calculations
  const activeWorkers = data.workers.filter((w) => w.status === "active").length;
  const totalWorkers = data.workers.length;
  const confirmedBookings = data.bookings.filter(
    (b) => b.hold_status === "simulated_hold_confirmed"
  ).length;
  const cancellations = data.cancelled_recovery.length;
  const totalSimulatedHold = data.bookings
    .filter((b) => b.hold_status === "simulated_hold_confirmed")
    .reduce((sum, b) => sum + b.slot_hold_amount_inr, 0);

  // Filtered data
  let filteredBookings = data.bookings;
  if (hubFilter) {
    filteredBookings = filteredBookings.filter((b) => b.hub_id === hubFilter);
  }
  if (statusFilter) {
    filteredBookings = filteredBookings.filter((b) => b.hold_status === statusFilter);
  }

  let filteredWorkers = data.workers;
  if (hubFilter) {
    filteredWorkers = filteredWorkers.filter((w) => w.hub_id === hubFilter);
  }

  const formatDate = (ymd: string) => {
    const parts = ymd.split("-");
    if (parts.length !== 3) return ymd;
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const month = parseInt(parts[1], 10) - 1;
    const day = parseInt(parts[2], 10);
    return `${day} ${months[month]}`;
  };

  const formatTime = (hhmm: string) => {
    const parts = hhmm.split(":");
    if (parts.length !== 2) return hhmm;
    let hour = parseInt(parts[0], 10);
    const min = parts[1];
    const ampm = hour >= 12 ? "PM" : "AM";
    if (hour > 12) hour -= 12;
    if (hour === 0) hour = 12;
    return `${hour}:${min} ${ampm}`;
  };

  const getHubDisplayName = (hubId: string) => {
    return data.hubs.find((h) => h.hub_id === hubId)?.display_name ?? hubId;
  };

  const statusColor = (status: string) => {
    if (status === "simulated_hold_confirmed") return "bg-confirmed-bg text-confirmed-fg";
    if (status === "cancelled_fog_illness") return "bg-conflict-bg text-conflict-fg";
    return "bg-admin-card-muted text-admin-muted";
  };

  const categoryLabel = (cat: string) => {
    const labels: Record<string, string> = {
      electrician: "Electrician",
      plumber: "Plumber",
      carpenter: "Carpenter",
      painter: "Painter",
      labour_helper: "Helper",
    };
    return labels[cat] ?? cat;
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold text-admin-ink dark:text-admin-ink">
            Hub Ops & Admin
          </h1>
          <p className="text-sm text-admin-muted dark:text-admin-muted mt-1">
            Human-in-the-loop operations — zero silent auto-rebooking
          </p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          {/* Backend Status */}
          <div
            className={`px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wide ${
              isMemory
                ? "bg-stale-bg text-stale-fg"
                : data.backend_mode === "dynamodb"
                ? "bg-confirmed-bg text-confirmed-fg"
                : "bg-conflict-bg text-conflict-fg"
            }`}
          >
            {isMemory ? "Memory Demo" : data.backend_mode === "dynamodb" ? "AWS DynamoDB Live" : "Backend Unconfigured"}
          </div>
          {/* Refresh Button */}
          <button
            type="button"
            onClick={fetchOps}
            disabled={loading}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-admin-card dark:bg-admin-card border border-admin-border dark:border-admin-border text-admin-text dark:text-admin-text font-semibold text-sm hover:bg-admin-hover dark:hover:bg-admin-hover disabled:opacity-50 transition-colors"
          >
            <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
          {/* Reset Demo Button (Memory only) */}
          {isMemory && (
            <button
              type="button"
              onClick={handleReset}
              disabled={resetLoading}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-conflict-fg text-white font-semibold text-sm hover:bg-red-700 disabled:opacity-50 transition-colors"
            >
              Reset Demo
            </button>
          )}
        </div>
      </div>

      {resetMessage && (
        <div className="rounded-lg bg-confirmed-bg border border-confirmed-fg/20 p-3 text-confirmed-fg text-sm">
          {resetMessage}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-admin-card dark:bg-admin-card border border-admin-border dark:border-admin-border rounded-lg p-4 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-primary-soft">
              <Users size={20} className="text-primary" />
            </div>
            <div className="flex-1">
              <div className="text-xs text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                Active Workers
              </div>
              <div className="text-2xl font-bold text-admin-ink dark:text-admin-ink tabular-nums">
                {activeWorkers} / {totalWorkers}
              </div>
            </div>
          </div>
        </div>

        <div className="bg-admin-card dark:bg-admin-card border border-admin-border dark:border-admin-border rounded-lg p-4 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-confirmed-bg">
              <Calendar size={20} className="text-confirmed-fg" />
            </div>
            <div className="flex-1">
              <div className="text-xs text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                Confirmed Bookings
              </div>
              <div className="text-2xl font-bold text-admin-ink dark:text-admin-ink tabular-nums">
                {confirmedBookings}
              </div>
            </div>
          </div>
        </div>

        <div className="bg-admin-card dark:bg-admin-card border border-admin-border dark:border-admin-border rounded-lg p-4 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-conflict-bg">
              <AlertTriangle size={20} className="text-conflict-fg" />
            </div>
            <div className="flex-1">
              <div className="text-xs text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                Cancellations (Fog/Illness)
              </div>
              <div className="text-2xl font-bold text-admin-ink dark:text-admin-ink tabular-nums">
                {cancellations}
              </div>
            </div>
          </div>
        </div>

        <div className="bg-admin-card dark:bg-admin-card border border-admin-border dark:border-admin-border rounded-lg p-4 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-accent-soft">
              <IndianRupee size={20} className="text-accent" />
            </div>
            <div className="flex-1">
              <div className="text-xs text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                Total Simulated Hold
              </div>
              <div className="text-2xl font-bold text-admin-ink dark:text-admin-ink tabular-nums">
                ₹{totalSimulatedHold}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Cancellation Recovery Hero Section */}
      {data.cancelled_recovery.length > 0 && (
        <div className="bg-stale-bg dark:bg-stale-bg/20 border border-stale-fg/20 rounded-lg p-6 shadow-md">
          <div className="flex items-center gap-3 mb-4">
            <AlertTriangle size={24} className="text-stale-fg" />
            <div>
              <h2 className="text-lg font-bold text-admin-ink dark:text-admin-ink">
                Cancellation Recovery ({data.cancelled_recovery.length})
              </h2>
              <p className="text-sm text-admin-muted dark:text-admin-muted">
                No auto-rebook — send message & confirm with customer first
              </p>
            </div>
          </div>
          <div className="space-y-4">
            {data.cancelled_recovery.map((cancel) => (
              <div
                key={cancel.booking_id}
                className="bg-admin-card dark:bg-admin-card border border-admin-border dark:border-admin-border rounded-lg p-4"
              >
                <div className="flex items-start justify-between gap-4 mb-3">
                  <div className="flex-1">
                    <div className="font-semibold text-admin-ink dark:text-admin-ink">
                      {cancel.customer_name} • {cancel.mobile}
                    </div>
                    <div className="text-sm text-admin-muted dark:text-admin-muted">
                      {getHubDisplayName(cancel.hub_id)} • {formatDate(cancel.date)}{" "}
                      {formatTime(cancel.slot_time)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-sm text-admin-muted dark:text-admin-muted">
                      Fee: <span className="font-bold text-admin-ink dark:text-admin-ink tabular-nums">₹{cancel.appointment_fee_inr}</span>
                    </div>
                    <div className="text-sm text-admin-muted dark:text-admin-muted">
                      Hold:{" "}
                      <span className="font-bold text-admin-ink dark:text-admin-ink tabular-nums">
                        {cancel.slot_hold_amount_inr === 0 ? "Pay full on visit" : `₹${cancel.slot_hold_amount_inr}`}
                      </span>
                    </div>
                    <div className="text-sm text-admin-muted dark:text-admin-muted">
                      Balance: <span className="font-bold text-admin-ink dark:text-admin-ink tabular-nums">₹{cancel.balance_on_visit_inr}</span>
                    </div>
                  </div>
                </div>
                {cancel.backup_workers.length > 0 && (
                  <div className="mb-3">
                    <div className="text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide mb-2">
                      Backup Workers (Same Hub)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {cancel.backup_workers.map((backup, idx) => (
                        <div
                          key={idx}
                          className="flex items-center gap-2 p-2 rounded bg-admin-card-muted dark:bg-admin-card-muted"
                        >
                          <div className="flex-1">
                            <div className="text-sm font-semibold text-admin-ink dark:text-admin-ink">
                              {backup.worker.name}
                            </div>
                            <div className="text-xs text-admin-muted dark:text-admin-muted">
                              ₹{backup.breakdown.appointment_fee_inr}
                            </div>
                          </div>
                          <div
                            className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                              backup.freshness.state === "confirmed_recent"
                                ? "bg-confirmed-bg text-confirmed-fg"
                                : "bg-stale-bg text-stale-fg"
                            }`}
                          >
                            {backup.freshness.state === "confirmed_recent" ? "✓ Today" : "Check"}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {cancel.whatsapp_draft && (
                  <div>
                    <div className="text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide mb-2">
                      WhatsApp Message Draft
                    </div>
                    <div className="relative">
                      <textarea
                        readOnly
                        value={cancel.whatsapp_draft}
                        className="w-full px-3 py-2 rounded-lg border border-admin-border dark:border-admin-border bg-admin-surface dark:bg-admin-surface text-admin-text dark:text-admin-text text-sm font-mono resize-none"
                        rows={4}
                      />
                      <button
                        type="button"
                        onClick={() => handleCopyWhatsApp(cancel.whatsapp_draft, cancel.booking_id)}
                        className="absolute top-2 right-2 flex items-center gap-1 px-3 py-1.5 rounded-lg bg-wa-accent text-white text-xs font-semibold hover:bg-wa-accent-hover transition-colors"
                      >
                        {copiedId === cancel.booking_id ? (
                          <>
                            <CheckCircle2 size={14} />
                            Copied!
                          </>
                        ) : (
                          <>
                            <Copy size={14} />
                            Copy WhatsApp Message
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tabbed Management View */}
      <div className="bg-admin-card dark:bg-admin-card border border-admin-border dark:border-admin-border rounded-lg shadow-sm overflow-hidden">
        {/* Tabs */}
        <div className="flex border-b border-admin-border dark:border-admin-border">
          <button
            type="button"
            onClick={() => setActiveTab("bookings")}
            className={`flex-1 px-4 py-3 text-sm font-semibold transition-colors ${
              activeTab === "bookings"
                ? "bg-admin-surface dark:bg-admin-surface text-primary border-b-2 border-primary"
                : "text-admin-muted dark:text-admin-muted hover:bg-admin-hover dark:hover:bg-admin-hover"
            }`}
          >
            Bookings ({data.bookings.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("workers")}
            className={`flex-1 px-4 py-3 text-sm font-semibold transition-colors ${
              activeTab === "workers"
                ? "bg-admin-surface dark:bg-admin-surface text-primary border-b-2 border-primary"
                : "text-admin-muted dark:text-admin-muted hover:bg-admin-hover dark:hover:bg-admin-hover"
            }`}
          >
            Workers ({data.workers.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("audit")}
            className={`flex-1 px-4 py-3 text-sm font-semibold transition-colors ${
              activeTab === "audit"
                ? "bg-admin-surface dark:bg-admin-surface text-primary border-b-2 border-primary"
                : "text-admin-muted dark:text-admin-muted hover:bg-admin-hover dark:hover:bg-admin-hover"
            }`}
          >
            Audit Log ({data.audit_events.length})
          </button>
        </div>

        {/* Tab Content */}
        <div className="p-4">
          {/* Bookings Tab */}
          {activeTab === "bookings" && (
            <div>
              <div className="flex gap-3 mb-4 flex-wrap">
                <select
                  value={hubFilter ?? ""}
                  onChange={(e) => setHubFilter(e.target.value || null)}
                  className="px-3 py-2 rounded-lg border border-admin-border dark:border-admin-border bg-admin-surface dark:bg-admin-surface text-admin-text dark:text-admin-text text-sm"
                >
                  <option value="">All Hubs</option>
                  {data.hubs.map((h) => (
                    <option key={h.hub_id} value={h.hub_id}>
                      {h.display_name}
                    </option>
                  ))}
                </select>
                <select
                  value={statusFilter ?? ""}
                  onChange={(e) => setStatusFilter(e.target.value || null)}
                  className="px-3 py-2 rounded-lg border border-admin-border dark:border-admin-border bg-admin-surface dark:bg-admin-surface text-admin-text dark:text-admin-text text-sm"
                >
                  <option value="">All Statuses</option>
                  <option value="simulated_hold_confirmed">Confirmed</option>
                  <option value="cancelled_fog_illness">Cancelled</option>
                </select>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-admin-card-muted dark:bg-admin-card-muted">
                    <tr>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                        Customer
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                        Hub
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                        Date & Time
                      </th>
                      <th className="px-3 py-2 text-right text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                        Fee / Hold / Balance
                      </th>
                      <th className="px-3 py-2 text-center text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                        Status
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                        Slot Key
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-admin-border dark:divide-admin-border">
                    {filteredBookings.map((b) => (
                      <tr key={b.booking_id} className="hover:bg-admin-hover dark:hover:bg-admin-hover">
                        <td className="px-3 py-2 text-admin-text dark:text-admin-text">
                          {b.customer_name}
                          <div className="text-xs text-admin-muted dark:text-admin-muted">{b.mobile}</div>
                        </td>
                        <td className="px-3 py-2 text-admin-text dark:text-admin-text">
                          {getHubDisplayName(b.hub_id)}
                        </td>
                        <td className="px-3 py-2 text-admin-text dark:text-admin-text whitespace-nowrap">
                          {formatDate(b.date)} {formatTime(b.slot_time)}
                        </td>
                        <td className="px-3 py-2 text-right text-admin-text dark:text-admin-text tabular-nums">
                          <div>₹{b.appointment_fee_inr}</div>
                          <div className="text-xs text-admin-muted dark:text-admin-muted">
                            ₹{b.slot_hold_amount_inr} / ₹{b.appointment_fee_inr - b.slot_hold_amount_inr}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-center">
                          <span className={`inline-flex px-2 py-1 rounded-full text-xs font-semibold ${statusColor(b.hold_status)}`}>
                            {b.hold_status === "simulated_hold_confirmed" ? "Confirmed" : "Cancelled"}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-xs font-mono text-admin-muted dark:text-admin-muted">
                          {b.slot_key}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Workers Tab */}
          {activeTab === "workers" && (
            <div>
              <div className="flex gap-3 mb-4 flex-wrap">
                <select
                  value={hubFilter ?? ""}
                  onChange={(e) => setHubFilter(e.target.value || null)}
                  className="px-3 py-2 rounded-lg border border-admin-border dark:border-admin-border bg-admin-surface dark:bg-admin-surface text-admin-text dark:text-admin-text text-sm"
                >
                  <option value="">All Hubs</option>
                  {data.hubs.map((h) => (
                    <option key={h.hub_id} value={h.hub_id}>
                      {h.display_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-admin-card-muted dark:bg-admin-card-muted">
                    <tr>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                        Worker
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                        Category
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                        Hub
                      </th>
                      <th className="px-3 py-2 text-center text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                        Freshness
                      </th>
                      <th className="px-3 py-2 text-right text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                        Fee / Hold
                      </th>
                      <th className="px-3 py-2 text-center text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                        Active Bookings
                      </th>
                      <th className="px-3 py-2 text-center text-xs font-semibold text-admin-muted dark:text-admin-muted uppercase tracking-wide">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-admin-border dark:divide-admin-border">
                    {filteredWorkers.map((w) => (
                      <tr key={w.worker_id} className="hover:bg-admin-hover dark:hover:bg-admin-hover">
                        <td className="px-3 py-2 text-admin-text dark:text-admin-text">
                          {w.name}
                          <div className="text-xs text-admin-muted dark:text-admin-muted">{w.contact}</div>
                        </td>
                        <td className="px-3 py-2 text-admin-text dark:text-admin-text">
                          {categoryLabel(w.category)}
                        </td>
                        <td className="px-3 py-2 text-admin-text dark:text-admin-text">
                          {getHubDisplayName(w.hub_id)}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <span
                            className={`inline-flex px-2 py-1 rounded-full text-xs font-semibold ${
                              w.freshness.state === "confirmed_recent"
                                ? "bg-confirmed-bg text-confirmed-fg"
                                : "bg-stale-bg text-stale-fg"
                            }`}
                          >
                            {w.freshness.state === "confirmed_recent" ? "✓ Today" : "Check"}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right text-admin-text dark:text-admin-text tabular-nums">
                          <div>₹{w.breakdown.appointment_fee_inr}</div>
                          <div className="text-xs text-admin-muted dark:text-admin-muted">₹{w.breakdown.slot_hold_amount_inr}</div>
                        </td>
                        <td className="px-3 py-2 text-center text-admin-text dark:text-admin-text tabular-nums">
                          {data.bookings.filter((b) => b.worker_id === w.worker_id && b.hold_status === "simulated_hold_confirmed").length}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <span
                            className={`inline-flex px-2 py-1 rounded-full text-xs font-semibold ${
                              w.status === "active" ? "bg-confirmed-bg text-confirmed-fg" : "bg-conflict-bg text-conflict-fg"
                            }`}
                          >
                            {w.status === "active" ? "Active" : "Unavailable"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Audit Log Tab */}
          {activeTab === "audit" && (
            <div className="space-y-3">
              {data.audit_events.length === 0 && (
                <p className="text-admin-muted dark:text-admin-muted text-center py-8">
                  No audit events yet
                </p>
              )}
              {data.audit_events.slice().reverse().map((event, idx) => {
                const eventColor = (type: string) => {
                  if (type.includes("confirmed")) return "bg-confirmed-bg text-confirmed-fg";
                  if (type.includes("replay")) return "bg-primary-soft text-primary";
                  if (type.includes("conflict")) return "bg-conflict-bg text-conflict-fg";
                  if (type.includes("unavailable")) return "bg-stale-bg text-stale-fg";
                  if (type.includes("registered")) return "bg-accent-soft text-accent";
                  return "bg-admin-card-muted text-admin-muted";
                };

                return (
                  <div
                    key={idx}
                    className="flex items-start gap-3 p-3 rounded-lg bg-admin-card-muted dark:bg-admin-card-muted"
                  >
                    <div className="mt-1">
                      <Clock size={16} className="text-admin-muted dark:text-admin-muted" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-semibold ${eventColor(event.event_type)}`}>
                          {event.event_type}
                        </span>
                        <span className="text-xs text-admin-muted dark:text-admin-muted">
                          {new Date(event.created_at).toLocaleString("en-IN")}
                        </span>
                      </div>
                      <div className="text-sm text-admin-text dark:text-admin-text">
                        <span className="font-semibold">{event.summary}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
