"use client";

import { useState } from "react";
import {
  User,
  Zap,
  Droplet,
  Hammer,
  Paintbrush,
  HardHat,
  CheckCircle,
  AlertTriangle,
} from "lucide-react";
import type { EnrichedWorker } from "@/components/ui-types";
import {
  formatShortDate,
  formatTime12h,
  humanizeCategory,
  buildAvatarInitials,
  getAvatarColorClass,
  type SupportedLang,
  LOCALES,
} from "./locales";

type WorkerChatFlowProps = {
  lang: SupportedLang;
  workers: EnrichedWorker[];
  onWorkerRegister: (data: any) => Promise<{ success: boolean; error?: string; suggestions?: string[]; normalized_hub_id?: string }>;
  onWorkerUnavailable: (worker_id: string, hub_id: string, reason: string) => Promise<any>;
};

type WizardStep =
  | "idle"
  | "name"
  | "category"
  | "mobile"
  | "hub"
  | "skills"
  | "fee"
  | "dates"
  | "summary";

const CATEGORY_ICONS: Record<string, any> = {
  electrician: Zap,
  plumber: Droplet,
  carpenter: Hammer,
  painter: Paintbrush,
  labour_helper: HardHat,
};

export function WorkerChatFlow({
  lang,
  workers,
  onWorkerRegister,
  onWorkerUnavailable,
}: WorkerChatFlowProps) {
  const t = LOCALES[lang];
  const [activeView, setActiveView] = useState<"main" | "list" | "register" | "unavailable">("main");
  const [wizardStep, setWizardStep] = useState<WizardStep>("idle");
  const [wizardData, setWizardData] = useState<any>({});
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [similarHubSuggestions, setSimilarHubSuggestions] = useState<string[] | null>(null);
  const [normalizedHubId, setNormalizedHubId] = useState<string | null>(null);
  const [unavailableWorker, setUnavailableWorker] = useState<EnrichedWorker | null>(null);
  const [unavailableReason, setUnavailableReason] = useState<string>("");
  const [unavailableResult, setUnavailableResult] = useState<any>(null);

  const handleAction = (action: "list" | "register" | "unavailable") => {
    setActiveView(action);
    if (action === "register") {
      setWizardStep("name");
      setWizardData({});
      setRegisterError(null);
      setSimilarHubSuggestions(null);
    }
    if (action === "unavailable") {
      setUnavailableWorker(null);
      setUnavailableReason("");
      setUnavailableResult(null);
    }
  };

  const handleWizardInput = (field: string, value: any) => {
    setWizardData((prev: any) => ({ ...prev, [field]: value }));
  };

  const nextStep = () => {
    const steps: WizardStep[] = ["name", "category", "mobile", "hub", "skills", "fee", "dates", "summary"];
    const currentIndex = steps.indexOf(wizardStep);
    if (currentIndex < steps.length - 1) {
      setWizardStep(steps[currentIndex + 1]);
    }
  };

  const handleWizardSubmit = async () => {
    setRegisterError(null);
    setSimilarHubSuggestions(null);

    const body = {
      hub_name: wizardData.hub_name || "",
      city_area: wizardData.city_area || "",
      confirm_new_hub: wizardData.confirm_new_hub || false,
      worker: {
        name: wizardData.name || "",
        contact: wizardData.mobile || "",
        category: wizardData.category || "labour_helper",
        experience_years: parseInt(wizardData.experience_years || "0", 10),
        skills: (wizardData.skills || "").split(",").map((s: string) => s.trim()).filter(Boolean),
        seasonal_tags: [],
        appointment_fee_inr: parseInt(wizardData.fee || "0", 10),
        slot_hold_amount_inr: parseInt(wizardData.hold || "0", 10),
        available_dates: (wizardData.dates || "")
          .split(",")
          .map((d: string) => d.trim())
          .filter(Boolean),
        available_slots: (wizardData.slots || "10:00,14:00,19:00")
          .split(",")
          .map((s: string) => s.trim())
          .filter(Boolean),
      },
    };

    const result = await onWorkerRegister(body);
    if (!result.success) {
      if (result.suggestions && result.suggestions.length > 0) {
        setSimilarHubSuggestions(result.suggestions);
        setNormalizedHubId(result.normalized_hub_id || null);
      } else {
        setRegisterError(result.error || "Registration failed");
      }
    } else {
      setActiveView("main");
      setWizardStep("idle");
      setWizardData({});
    }
  };

  const handleUseSuggestedHub = (suggestion: string) => {
    handleWizardInput("hub_name", suggestion);
    handleWizardInput("confirm_new_hub", false);
    setSimilarHubSuggestions(null);
    setWizardStep("summary");
  };

  const handleCreateNewHub = () => {
    handleWizardInput("confirm_new_hub", true);
    setSimilarHubSuggestions(null);
    setWizardStep("summary");
  };

  const handleUnavailableSubmit = async () => {
    if (!unavailableWorker || !unavailableReason) return;
    const result = await onWorkerUnavailable(
      unavailableWorker.worker_id,
      unavailableWorker.hub_id,
      unavailableReason
    );
    setUnavailableResult(result);
  };

  // Main 3-button view
  if (activeView === "main") {
    return (
      <div className="flex flex-col gap-4 p-4">
        <div className="text-center mb-4">
          <h3 className="text-lg font-bold text-wa-ink dark:text-wa-ink">
            {t.worker_sahayak}
          </h3>
          <p className="text-sm text-wa-muted dark:text-wa-muted">{t.greeting_worker}</p>
        </div>
        <button
          type="button"
          onClick={() => handleAction("list")}
          className="w-full py-4 rounded-xl bg-wa-accent text-white font-bold text-base hover:bg-wa-accent-hover transition-colors shadow-md"
        >
          {t.worker_action_1}
        </button>
        <button
          type="button"
          onClick={() => handleAction("register")}
          className="w-full py-4 rounded-xl bg-primary text-white font-bold text-base hover:bg-primary-hover transition-colors shadow-md"
        >
          {t.worker_action_2}
        </button>
        <button
          type="button"
          onClick={() => handleAction("unavailable")}
          className="w-full py-4 rounded-xl bg-conflict-fg text-white font-bold text-base hover:bg-red-700 transition-colors shadow-md"
        >
          {t.worker_action_3}
        </button>
      </div>
    );
  }

  // Worker List View
  if (activeView === "list") {
    return (
      <div className="flex flex-col gap-3 p-4">
        <button
          type="button"
          onClick={() => setActiveView("main")}
          className="text-sm text-wa-accent dark:text-wa-accent hover:underline self-start"
        >
          ← {t.back}
        </button>
        <h3 className="text-lg font-bold text-wa-ink dark:text-wa-ink mb-2">
          {t.worker_list_title}
        </h3>
        {workers.length === 0 && (
          <p className="text-sm text-wa-muted dark:text-wa-muted">{t.no_bookings}</p>
        )}
        {workers.map((w) => (
          <div
            key={w.worker_id}
            className="rounded-lg bg-wa-surface dark:bg-wa-surface border border-wa-border dark:border-wa-border p-3"
          >
            <div className="flex items-start gap-2 mb-2">
              <div
                className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold ${getAvatarColorClass(
                  w.name
                )}`}
              >
                {buildAvatarInitials(w.name)}
              </div>
              <div className="flex-1">
                <div className="font-semibold text-sm text-wa-ink dark:text-wa-ink">
                  {w.name}
                </div>
                <div className="text-xs text-wa-muted dark:text-wa-muted">
                  {w.hub_display_name}
                </div>
              </div>
              <div
                className={`px-2 py-0.5 rounded-full text-xs font-bold uppercase ${
                  w.status === "active"
                    ? "bg-confirmed-bg text-confirmed-fg"
                    : "bg-conflict-bg text-conflict-fg"
                }`}
              >
                {w.status}
              </div>
            </div>
            <div className="text-xs text-wa-muted dark:text-wa-muted mb-2">
              {humanizeCategory(w.category, lang)} • ₹{w.breakdown.appointment_fee_inr}
            </div>
            <div className="text-xs text-wa-muted dark:text-wa-muted">
              {t.active_bookings}: {w.locked_slots.length}
            </div>
            {w.locked_slots.length > 0 && (
              <div className="mt-2 flex flex-col gap-1">
                {w.locked_slots.slice(0, 3).map((ls, lsi) => (
                  <div
                    key={lsi}
                    className="text-xs text-wa-muted dark:text-wa-muted"
                  >
                    • {formatShortDate(ls.date)} {formatTime12h(ls.slot_time)}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    );
  }

  // Registration Wizard
  if (activeView === "register") {
    return (
      <div className="flex flex-col gap-3 p-4">
        <button
          type="button"
          onClick={() => setActiveView("main")}
          className="text-sm text-wa-accent dark:text-wa-accent hover:underline self-start"
        >
          ← {t.back}
        </button>

        {registerError && (
          <div className="rounded-lg bg-conflict-bg border border-conflict-fg/20 p-3 text-sm text-conflict-fg">
            {registerError}
          </div>
        )}

        {similarHubSuggestions && similarHubSuggestions.length > 0 && (
          <div className="rounded-lg bg-stale-bg border border-stale-fg/20 p-3">
            <h4 className="text-sm font-semibold text-stale-fg mb-2">
              {t.similar_hub_question}
            </h4>
            <div className="flex flex-col gap-2">
              {similarHubSuggestions.map((s, si) => (
                <button
                  key={si}
                  type="button"
                  onClick={() => handleUseSuggestedHub(s)}
                  className="w-full py-2 rounded-lg bg-white dark:bg-wa-surface border border-wa-border dark:border-wa-border text-sm font-semibold text-wa-ink dark:text-wa-ink hover:bg-wa-panel dark:hover:bg-wa-panel transition-colors"
                >
                  {s}
                </button>
              ))}
              <button
                type="button"
                onClick={handleCreateNewHub}
                className="w-full py-2 rounded-lg bg-accent text-white font-semibold text-sm hover:bg-accent-hover transition-colors"
              >
                {t.create_new_hub}
              </button>
            </div>
          </div>
        )}

        {wizardStep === "name" && (
          <div className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4">
            <h4 className="text-sm font-semibold text-wa-ink dark:text-wa-ink mb-3">
              {t.worker_step_name}
            </h4>
            <input
              type="text"
              value={wizardData.name || ""}
              onChange={(e) => handleWizardInput("name", e.target.value)}
              placeholder={t.name_placeholder}
              className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-surface dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary mb-3"
            />
            <button
              type="button"
              onClick={nextStep}
              disabled={!wizardData.name}
              className="w-full py-2 rounded-lg bg-wa-accent text-white font-semibold text-sm hover:bg-wa-accent-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {t.next_button}
            </button>
          </div>
        )}

        {wizardStep === "category" && (
          <div className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4">
            <h4 className="text-sm font-semibold text-wa-ink dark:text-wa-ink mb-3">
              {t.worker_step_category}
            </h4>
            <div className="grid grid-cols-2 gap-3 mb-3">
              {Object.entries(CATEGORY_ICONS).map(([cat, Icon]) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    handleWizardInput("category", cat);
                    nextStep();
                  }}
                  className="flex flex-col items-center gap-2 py-4 rounded-lg bg-wa-surface dark:bg-wa-surface border border-wa-border dark:border-wa-border hover:bg-primary hover:text-white hover:border-primary transition-all"
                >
                  <Icon size={28} />
                  <span className="text-xs font-semibold">
                    {humanizeCategory(cat, lang)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {wizardStep === "mobile" && (
          <div className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4">
            <h4 className="text-sm font-semibold text-wa-ink dark:text-wa-ink mb-3">
              {t.worker_step_mobile}
            </h4>
            <input
              type="tel"
              value={wizardData.mobile || ""}
              onChange={(e) => handleWizardInput("mobile", e.target.value)}
              placeholder={t.mobile_placeholder}
              className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-surface dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary mb-3"
            />
            <button
              type="button"
              onClick={nextStep}
              disabled={!wizardData.mobile}
              className="w-full py-2 rounded-lg bg-wa-accent text-white font-semibold text-sm hover:bg-wa-accent-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {t.next_button}
            </button>
          </div>
        )}

        {wizardStep === "hub" && (
          <div className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4">
            <h4 className="text-sm font-semibold text-wa-ink dark:text-wa-ink mb-3">
              {t.worker_step_hub}
            </h4>
            <input
              type="text"
              value={wizardData.hub_name || ""}
              onChange={(e) => handleWizardInput("hub_name", e.target.value)}
              placeholder="Chowk ka naam"
              className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-surface dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary mb-2"
            />
            <input
              type="text"
              value={wizardData.city_area || ""}
              onChange={(e) => handleWizardInput("city_area", e.target.value)}
              placeholder="City/Area (optional)"
              className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-surface dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary mb-3"
            />
            <button
              type="button"
              onClick={nextStep}
              disabled={!wizardData.hub_name}
              className="w-full py-2 rounded-lg bg-wa-accent text-white font-semibold text-sm hover:bg-wa-accent-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {t.next_button}
            </button>
          </div>
        )}

        {wizardStep === "skills" && (
          <div className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4">
            <h4 className="text-sm font-semibold text-wa-ink dark:text-wa-ink mb-3">
              {t.worker_step_skills}
            </h4>
            <input
              type="text"
              value={wizardData.skills || ""}
              onChange={(e) => handleWizardInput("skills", e.target.value)}
              placeholder="Comma-separated skills"
              className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-surface dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary mb-2"
            />
            <input
              type="number"
              value={wizardData.experience_years || ""}
              onChange={(e) => handleWizardInput("experience_years", e.target.value)}
              placeholder="Experience (years)"
              className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-surface dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary mb-3"
            />
            <button
              type="button"
              onClick={nextStep}
              className="w-full py-2 rounded-lg bg-wa-accent text-white font-semibold text-sm hover:bg-wa-accent-hover transition-colors"
            >
              {t.next_button}
            </button>
          </div>
        )}

        {wizardStep === "fee" && (
          <div className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4">
            <h4 className="text-sm font-semibold text-wa-ink dark:text-wa-ink mb-3">
              {t.worker_step_fee}
            </h4>
            <input
              type="number"
              value={wizardData.fee || ""}
              onChange={(e) => handleWizardInput("fee", e.target.value)}
              placeholder="Fee (₹)"
              className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-surface dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary mb-2"
            />
            <input
              type="number"
              value={wizardData.hold || "0"}
              onChange={(e) => handleWizardInput("hold", e.target.value)}
              placeholder="Hold (₹, default 0)"
              className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-surface dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary mb-3"
            />
            <button
              type="button"
              onClick={nextStep}
              disabled={!wizardData.fee}
              className="w-full py-2 rounded-lg bg-wa-accent text-white font-semibold text-sm hover:bg-wa-accent-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {t.next_button}
            </button>
          </div>
        )}

        {wizardStep === "dates" && (
          <div className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4">
            <h4 className="text-sm font-semibold text-wa-ink dark:text-wa-ink mb-3">
              {t.worker_step_dates}
            </h4>
            <input
              type="text"
              value={wizardData.dates || ""}
              onChange={(e) => handleWizardInput("dates", e.target.value)}
              placeholder="e.g., 2026-12-19,2026-12-20"
              className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-surface dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary mb-2"
            />
            <input
              type="text"
              value={wizardData.slots || "10:00,14:00,19:00"}
              onChange={(e) => handleWizardInput("slots", e.target.value)}
              placeholder="e.g., 10:00,14:00,19:00"
              className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-surface dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary mb-3"
            />
            <button
              type="button"
              onClick={nextStep}
              disabled={!wizardData.dates}
              className="w-full py-2 rounded-lg bg-wa-accent text-white font-semibold text-sm hover:bg-wa-accent-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {t.next_button}
            </button>
          </div>
        )}

        {wizardStep === "summary" && (
          <div className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4">
            <h4 className="text-sm font-semibold text-wa-ink dark:text-wa-ink mb-3">
              {t.worker_step_summary}
            </h4>
            <div className="bg-wa-surface dark:bg-wa-surface rounded-lg p-3 mb-3 text-xs text-wa-muted dark:text-wa-muted space-y-1">
              <div>Name: <strong className="text-wa-ink dark:text-wa-ink">{wizardData.name}</strong></div>
              <div>Category: <strong className="text-wa-ink dark:text-wa-ink">{humanizeCategory(wizardData.category, lang)}</strong></div>
              <div>Mobile: <strong className="text-wa-ink dark:text-wa-ink">{wizardData.mobile}</strong></div>
              <div>Hub: <strong className="text-wa-ink dark:text-wa-ink">{wizardData.hub_name}</strong></div>
              <div>Fee: <strong className="text-wa-ink dark:text-wa-ink">₹{wizardData.fee}</strong></div>
              <div>Hold: <strong className="text-wa-ink dark:text-wa-ink">₹{wizardData.hold || "0"}</strong></div>
            </div>
            <button
              type="button"
              onClick={handleWizardSubmit}
              className="w-full py-3 rounded-lg bg-emerald-600 text-white font-bold text-sm hover:bg-emerald-700 transition-colors"
            >
              {t.save_button}
            </button>
          </div>
        )}
      </div>
    );
  }

  // Unavailable View
  if (activeView === "unavailable") {
    return (
      <div className="flex flex-col gap-3 p-4">
        <button
          type="button"
          onClick={() => setActiveView("main")}
          className="text-sm text-wa-accent dark:text-wa-accent hover:underline self-start"
        >
          ← {t.back}
        </button>
        <h3 className="text-lg font-bold text-wa-ink dark:text-wa-ink mb-2">
          {t.worker_action_3}
        </h3>

        {!unavailableWorker && (
          <>
            <p className="text-sm text-wa-muted dark:text-wa-muted mb-2">
              {t.fog_illness}
            </p>
            <div className="flex flex-col gap-2">
              {workers.map((w) => (
                <button
                  key={w.worker_id}
                  type="button"
                  onClick={() => setUnavailableWorker(w)}
                  className="rounded-lg bg-wa-surface dark:bg-wa-surface border border-wa-border dark:border-wa-border p-3 text-left hover:bg-wa-panel dark:hover:bg-wa-panel transition-colors"
                >
                  <div className="font-semibold text-sm text-wa-ink dark:text-wa-ink">
                    {w.name}
                  </div>
                  <div className="text-xs text-wa-muted dark:text-wa-muted">
                    {w.hub_display_name}
                  </div>
                </button>
              ))}
            </div>
          </>
        )}

        {unavailableWorker && !unavailableResult && (
          <div className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4">
            <h4 className="text-sm font-semibold text-wa-ink dark:text-wa-ink mb-3">
              {unavailableWorker.name}
            </h4>
            <p className="text-xs text-wa-muted dark:text-wa-muted mb-3">
              {t.fog_illness}
            </p>
            <div className="flex flex-col gap-2 mb-3">
              {[
                { label: t.fog_reason, value: "Winter fog" },
                { label: t.illness_reason, value: "Illness" },
                { label: t.important_reason, value: "Urgent personal work" },
              ].map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setUnavailableReason(option.value)}
                  className={`py-2 px-3 rounded-lg text-sm font-semibold transition-colors ${
                    unavailableReason === option.value
                      ? "bg-accent text-white border-accent"
                      : "bg-wa-surface dark:bg-wa-surface border border-wa-border dark:border-wa-border text-wa-ink dark:text-wa-ink hover:bg-wa-panel dark:hover:bg-wa-panel"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleUnavailableSubmit}
              disabled={!unavailableReason}
              className="w-full py-3 rounded-lg bg-conflict-fg text-white font-bold text-sm hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {t.cancel_confirm}
            </button>
          </div>
        )}

        {unavailableResult && (
          <div className="rounded-xl bg-stale-bg border border-stale-fg/20 p-4">
            <div className="flex items-center gap-2 mb-2">
              <CheckCircle size={18} className="text-stale-fg" />
              <h4 className="text-sm font-semibold text-stale-fg">
                {t.worker_unavailable_confirmed}
              </h4>
            </div>
            <p className="text-xs text-wa-muted dark:text-wa-muted mb-3">
              {t.worker_unavailable_for_date.replace("{date}", formatShortDate(unavailableResult.unavailable_date ?? ""))}. {t.worker_available_tomorrow}
            </p>
            {unavailableResult.affected_bookings.length > 0 && (
              <div className="text-xs text-wa-muted dark:text-wa-muted">
                Affected bookings: {unavailableResult.affected_bookings.length}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveView("main");
                setUnavailableWorker(null);
                setUnavailableResult(null);
              }}
              className="w-full mt-3 py-2 rounded-lg bg-wa-accent text-white font-semibold text-sm hover:bg-wa-accent-hover transition-colors"
            >
              {t.back}
            </button>
          </div>
        )}
      </div>
    );
  }

  return null;
}
