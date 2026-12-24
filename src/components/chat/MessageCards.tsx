"use client";

import { useState } from "react";
import { MapPin, CheckCheck, AlertCircle, User } from "lucide-react";
import type {
  AgentUiCard,
  WorkerCardData,
  DisambiguationCandidate,
  MarketHub,
  AlternativeOption,
  QuickReply,
} from "@/components/ui-types";
import type { EnrichedWorker } from "@/components/ui-types";
import {
  formatShortDate,
  formatTime12h,
  humanizeCategory,
  buildAvatarInitials,
  getAvatarColorClass,
  getHubDisplayName,
  type SupportedLang,
  LOCALES,
} from "./locales";

export function QuickReplyChips({
  replies,
  onQuickReply,
}: {
  replies: QuickReply[];
  onQuickReply?: (message: string) => void;
}) {
  if (replies.length === 0 || !onQuickReply) return null;
  return (
    <div className="flex flex-wrap gap-2 mt-3">
      {replies.map((qr, i) => (
        <button
          key={i}
          type="button"
          onClick={() => onQuickReply(qr.message)}
          className="px-3 py-1.5 rounded-full bg-white dark:bg-wa-surface border border-wa-border dark:border-wa-border text-xs font-semibold text-wa-ink dark:text-wa-ink hover:bg-accent hover:text-white hover:border-accent transition-colors"
        >
          {qr.label}
        </button>
      ))}
    </div>
  );
}

type MessageCardsProps = {
  cards: AgentUiCard[];
  lang: SupportedLang;
  hubs: { hub_id: string; display_name: string }[];
  onPrefill?: (hub_id: string, worker_id: string, date: string, slot_time: string) => void;
  onBookingSubmit?: (
    hub_id: string,
    worker_id: string,
    date: string,
    slot_time: string,
    customer_name: string,
    mobile: string,
    idempotency_key: string
  ) => void;
  onBackupBooking?: (worker_id: string, hub_id: string, date: string, slot_time: string) => void;
  onCancelBooking?: (booking_id: string, mobile: string, reason?: string) => void;
  onRescheduleBooking?: (booking_id: string, mobile: string, date: string, slot_time: string) => void;
  onQuickReply?: (message: string) => void;
  cardIdPrefix: string;
};

export function MessageCards({
  cards,
  lang,
  hubs,
  onPrefill,
  onBookingSubmit,
  onBackupBooking,
  onCancelBooking,
  onRescheduleBooking,
  onQuickReply,
  cardIdPrefix,
}: MessageCardsProps) {
  const t = LOCALES[lang];

  const alternativesForCard = (card: AgentUiCard): AlternativeOption[] => {
    if (card.type === "worker_unavailable") {
      return card.alternatives ?? (card.next_day_alternative ? [card.next_day_alternative] : []);
    }
    if (card.type === "slot_conflict") {
      if (card.alternatives && card.alternatives.length > 0) return card.alternatives;
      const parts = card.slot_key.split("#");
      const date = parts[1] ?? "";
      const slot = parts[2] ?? "";
      const list: AlternativeOption[] = [];
      if (card.next_day_alternative) list.push(card.next_day_alternative);
      for (const b of card.backup_workers ?? []) {
        list.push({
          kind: "backup_worker",
          worker: b.worker,
          freshness: b.freshness,
          breakdown: b.breakdown,
          date,
          slot_time: slot,
        });
      }
      return list;
    }
    return [];
  };

  const quickRepliesFor = (card: AgentUiCard): QuickReply[] => {
    if (
      card.type === "worker_registration_preview" ||
      card.type === "worker_availability_preview"
    ) {
      return card.quick_replies ?? [];
    }
    return alternativesForCard(card).slice(0, 3).map((alt) => ({
      label:
        alt.kind === "same_worker_next_day"
          ? `${t.quick_kal} ${formatTime12h(alt.slot_time)}`
          : `${t.quick_backup} ${alt.worker.name}`,
      message: `Book ${alt.worker.worker_id} at ${alt.date} ${alt.slot_time}`,
    }));
  };
  const [previewForms, setPreviewForms] = useState<
    Record<string, { name: string; mobile: string; showAdvanced: boolean }>
  >({});
  const [previewKeys, setPreviewKeys] = useState<Record<string, string>>({});
  const [expandedHubChoices, setExpandedHubChoices] = useState<
    Record<string, boolean>
  >({});

  const updatePreviewForm = (
    key: string,
    field: "name" | "mobile" | "showAdvanced",
    value: string | boolean
  ) => {
    setPreviewForms((prev) => ({
      ...prev,
      [key]: { ...prev[key], [field]: value },
    }));
  };

  const getPreviewForm = (key: string, defaults?: { name?: string; mobile?: string }) => {
    const saved = previewForms[key];
    return {
      name: saved?.name || defaults?.name || "",
      mobile: saved?.mobile || defaults?.mobile || "",
      showAdvanced: saved?.showAdvanced ?? false,
    };
  };

  return (
    <div className="flex flex-col gap-3">
      {cards.map((card, idx) => {
        const cardId = `${cardIdPrefix}_${idx}`;
        switch (card.type) {
          case "worker_list": {
            const hub = card.hub as MarketHub;
            return (
              <div
                key={cardId}
                className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4 shadow-sm"
              >
                <h4 className="text-sm font-bold text-wa-ink dark:text-wa-ink mb-3 flex items-center gap-2">
                  <MapPin size={16} />
                  {hub.display_name} ({hub.city_area})
                </h4>
                <div className="flex flex-col gap-3">
                  {card.workers.map((w: WorkerCardData) => {
                    const dateEntries = Object.entries(w.open_slots_by_date);
                    return (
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
                          <div className="flex-1 min-w-0">
                            <div className="font-semibold text-sm text-wa-ink dark:text-wa-ink">
                              {w.name}
                            </div>
                            <div className="text-xs text-wa-muted dark:text-wa-muted">
                              {humanizeCategory(w.category, lang)}
                            </div>
                          </div>
                          <div
                            className={`px-2 py-0.5 rounded-full text-xs font-bold uppercase tracking-wide ${
                              w.freshness.state === "confirmed_recent"
                                ? "bg-confirmed-bg text-confirmed-fg"
                                : "bg-stale-bg text-stale-fg"
                            }`}
                          >
                            {w.freshness.state === "confirmed_recent"
                              ? t.freshness_confirmed
                              : t.freshness_stale}
                          </div>
                        </div>
                        <div className="text-xs text-wa-muted dark:text-wa-muted mb-2 flex gap-3">
                          <div>
                            {t.fee_label}: <span className="font-bold text-wa-ink dark:text-wa-ink tabular-nums">₹{w.appointment_fee_inr}</span>
                          </div>
                          <div>
                            {w.slot_hold_amount_inr === 0 ? (
                              <span className="text-stale-fg">{t.pay_on_visit}</span>
                            ) : (
                              <>
                                {t.hold_label}: <span className="font-bold text-wa-ink dark:text-wa-ink tabular-nums">₹{w.slot_hold_amount_inr}</span>
                              </>
                            )}
                          </div>
                          <div>
                            {t.balance_label}:{" "}
                            <span className="font-bold text-wa-ink dark:text-wa-ink tabular-nums">
                              ₹{w.appointment_fee_inr - w.slot_hold_amount_inr}
                            </span>
                          </div>
                        </div>
                        {dateEntries.length > 0 && (
                          <div className="flex flex-col gap-2">
                            {dateEntries.map(([date, slots]) => (
                              <div key={date}>
                                <div className="text-xs font-semibold text-wa-muted dark:text-wa-muted mb-1">
                                  {formatShortDate(date)}
                                </div>
                                <div className="flex gap-2 flex-wrap">
                                  {slots.map((slot) => (
                                    <button
                                      key={slot}
                                      type="button"
                                      onClick={() =>
                                        onPrefill?.(hub.hub_id, w.worker_id, date, slot)
                                      }
                                      className="px-3 py-1.5 rounded-lg bg-wa-surface dark:bg-wa-panel border border-wa-border dark:border-wa-border text-xs font-semibold text-wa-ink dark:text-wa-ink hover:bg-accent hover:text-white hover:border-accent transition-all"
                                    >
                                      {formatTime12h(slot)}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          }

          case "hub_choices": {
            const candidates = expandedHubChoices[cardId]
              ? card.candidates
              : card.candidates.slice(0, 8);
            return (
              <div
                key={cardId}
                className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4 shadow-sm"
              >
                <h4 className="text-sm font-semibold text-wa-ink dark:text-wa-ink mb-2">
                  {card.query}
                </h4>
                <div className="flex flex-wrap gap-2">
                  {candidates.map((h: MarketHub) => (
                    <button
                      key={h.hub_id}
                      type="button"
                      onClick={() => {
                        if (onQuickReply) {
                          onQuickReply(h.display_name);
                        } else {
                          const event = new CustomEvent("chowksetu:hub-selected", {
                            detail: { hub_name: h.display_name },
                          });
                          window.dispatchEvent(event);
                        }
                      }}
                      className="flex items-center gap-2 px-4 py-2 rounded-full bg-wa-surface dark:bg-wa-panel border border-wa-border dark:border-wa-border text-sm font-semibold text-wa-ink dark:text-wa-ink hover:bg-accent hover:text-white hover:border-accent transition-all"
                    >
                      <MapPin size={14} />
                      {h.display_name}
                    </button>
                  ))}
                  {card.candidates.length > 8 && !expandedHubChoices[cardId] && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedHubChoices((previous) => ({
                          ...previous,
                          [cardId]: true,
                        }))
                      }
                      className="rounded-full border border-wa-border px-4 py-2 text-sm font-semibold text-wa-ink hover:bg-wa-surface dark:text-wa-ink"
                    >
                      {lang === "en"
                        ? "Show more"
                        : lang === "hi"
                          ? "और देखें"
                          : lang === "bho"
                            ? "आउर देखीं"
                            : "Aur dekhein"}
                    </button>
                  )}
                </div>
              </div>
            );
          }

          case "worker_disambiguation": {
            return (
              <div
                key={cardId}
                className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4 shadow-sm"
              >
                <h4 className="text-sm font-semibold text-wa-ink dark:text-wa-ink mb-3">
                  {card.query}
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {card.candidates.map((cand: DisambiguationCandidate) => (
                    <div
                      key={cand.worker_id}
                      className="rounded-lg bg-wa-surface dark:bg-wa-surface border border-wa-border dark:border-wa-border p-3"
                    >
                      <div className="flex items-start gap-2 mb-2">
                        <div
                          className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold ${getAvatarColorClass(
                            cand.name
                          )}`}
                        >
                          {buildAvatarInitials(cand.name)}
                        </div>
                        <div className="flex-1">
                          <div className="font-semibold text-sm text-wa-ink dark:text-wa-ink">
                            {cand.name}
                          </div>
                          <div className="text-xs text-wa-muted dark:text-wa-muted">
                            {cand.hub_display_name}
                          </div>
                        </div>
                      </div>
                      <div className="text-xs text-wa-muted dark:text-wa-muted mb-2">
                        {t.fee_label}: ₹{cand.appointment_fee_inr}
                      </div>
                      <div
                        className={`inline-flex px-2 py-0.5 rounded-full text-xs font-bold uppercase tracking-wide mb-2 ${
                          cand.freshness.state === "confirmed_recent"
                            ? "bg-confirmed-bg text-confirmed-fg"
                            : "bg-stale-bg text-stale-fg"
                        }`}
                      >
                        {cand.freshness.state === "confirmed_recent"
                          ? t.freshness_confirmed
                          : t.freshness_stale}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const event = new CustomEvent("chowksetu:worker-picked", {
                            detail: { worker_id: cand.worker_id },
                          });
                          window.dispatchEvent(event);
                        }}
                        className="w-full mt-2 px-3 py-2 rounded-lg bg-primary text-white font-semibold text-sm hover:bg-primary-hover transition-colors"
                      >
                        {t.pick_worker}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            );
          }

          case "booking_preview": {
            // Belt-and-suspenders: hide preview if this turn already has a confirmed booking card.
            if (cards.some((c) => c.type === "booking_confirmed")) {
              return null;
            }
            // Pure stable key derived from card content — no render-phase ref mutation.
            const stableKey =
              previewKeys[cardId] ??
              `${cardId}_${card.worker.worker_id}_${card.date}_${card.slot_time}`;
            const form = getPreviewForm(cardId, {
              name: card.customer_name ?? "",
              mobile: card.mobile ?? "",
            });
            const hub = card.hub as MarketHub;
            // Build WorkerCardData-like object from card.worker + card.breakdown + card.freshness
            const w = {
              worker_id: card.worker.worker_id,
              name: card.worker.name,
              category: card.worker.category,
              appointment_fee_inr: card.breakdown.appointment_fee_inr,
              slot_hold_amount_inr: card.breakdown.slot_hold_amount_inr,
              freshness: card.freshness,
              breakdown: card.breakdown,
              open_slots_by_date: {},
            };
            return (
              <div
                key={cardId}
                className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4 shadow-sm"
              >
                <h4 className="text-sm font-bold text-wa-ink dark:text-wa-ink mb-3">
                  {t.booking_confirm}
                </h4>
                <div className="bg-wa-surface dark:bg-wa-surface rounded-lg p-3 mb-3 text-xs text-wa-muted dark:text-wa-muted space-y-1">
                  <div className="flex justify-between">
                    <span>Worker:</span>
                    <span className="font-semibold text-wa-ink dark:text-wa-ink">{w.name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Hub:</span>
                    <span className="font-semibold text-wa-ink dark:text-wa-ink">
                      {hub.display_name}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t.date_label}:</span>
                    <span className="font-semibold text-wa-ink dark:text-wa-ink">
                      {formatShortDate(card.date)} {formatTime12h(card.slot_time)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t.fee_label}:</span>
                    <span className="font-bold text-wa-ink dark:text-wa-ink tabular-nums">
                      ₹{w.appointment_fee_inr}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t.hold_label}:</span>
                    <span className="font-bold text-wa-ink dark:text-wa-ink tabular-nums">
                      {w.slot_hold_amount_inr === 0
                        ? t.pay_on_visit
                        : `₹${w.slot_hold_amount_inr}`}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t.balance_label}:</span>
                    <span className="font-bold text-wa-ink dark:text-wa-ink tabular-nums">
                      ₹{w.appointment_fee_inr - w.slot_hold_amount_inr}
                    </span>
                  </div>
                </div>
                <div className="space-y-2 mb-3">
                  <input
                    type="text"
                    placeholder={t.name_placeholder}
                    value={form.name}
                    onChange={(e) => updatePreviewForm(cardId, "name", e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-surface dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                  <input
                    type="tel"
                    placeholder={t.mobile_placeholder}
                    value={form.mobile}
                    onChange={(e) => updatePreviewForm(cardId, "mobile", e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-surface dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
                <details className="mb-3">
                  <summary className="text-xs text-wa-muted dark:text-wa-muted cursor-pointer hover:text-wa-ink dark:hover:text-wa-ink">
                    {t.demo_advanced}
                  </summary>
                  <div className="mt-2 p-2 rounded bg-admin-card-muted dark:bg-admin-card-muted text-xs space-y-1">
                    <div className="flex justify-between items-center">
                      <span className="text-admin-muted dark:text-admin-muted">
                        {t.idempotency_key_label}:
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewKeys((prev) => ({
                            ...prev,
                            [cardId]: crypto.randomUUID(),
                          }));
                          updatePreviewForm(cardId, "showAdvanced", !form.showAdvanced);
                        }}
                        className="px-2 py-1 rounded bg-admin-border dark:bg-admin-border text-admin-text dark:text-admin-text text-xs hover:bg-admin-border-strong dark:hover:bg-admin-border-strong"
                      >
                        {t.new_key_button}
                      </button>
                    </div>
                    <div className="font-mono text-xs text-admin-muted dark:text-admin-muted break-all">
                      {stableKey}
                    </div>
                  </div>
                </details>
                <div className="text-xs text-wa-muted dark:text-wa-muted mb-3 italic">
                  {t.simulated_note}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!form.name.trim() || !form.mobile.trim()) return;
                    onBookingSubmit?.(
                      hub.hub_id,
                      w.worker_id,
                      card.date,
                      card.slot_time,
                      form.name.trim(),
                      form.mobile.trim(),
                      stableKey
                    );
                  }}
                  disabled={!form.name.trim() || !form.mobile.trim()}
                  className="w-full py-3 rounded-lg bg-emerald-600 text-white font-bold text-sm hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {t.booking_confirm}
                </button>
              </div>
            );
          }

          case "booking_confirmed": {
            const booking = card.booking;
            return (
              <div
                key={cardId}
                className="rounded-xl bg-confirmed-bg border border-confirmed-fg/20 p-4 shadow-sm"
              >
                <div className="flex items-center gap-2 mb-3">
                  <CheckCheck size={20} className="text-confirmed-fg" />
                  <h4 className="text-sm font-bold text-confirmed-fg">
                    {t.booking_ref}: {booking.booking_id}
                  </h4>
                </div>
                {card.is_replay && (
                  <div className="inline-flex px-2 py-1 rounded-full bg-stale-bg text-stale-fg text-xs font-semibold mb-2">
                    {t.replay_badge}
                  </div>
                )}
                <div className="bg-white dark:bg-wa-surface rounded-lg p-3 text-xs text-wa-muted dark:text-wa-muted space-y-1">
                  <div className="flex justify-between">
                    <span>{t.fee_label}:</span>
                    <span className="font-bold text-confirmed-fg tabular-nums">
                      ₹{booking.appointment_fee_inr}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t.hold_label}:</span>
                    <span className="font-bold text-confirmed-fg tabular-nums">
                      {booking.slot_hold_amount_inr === 0
                        ? t.pay_on_visit
                        : `₹${booking.slot_hold_amount_inr}`}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t.balance_label}:</span>
                    <span className="font-bold text-confirmed-fg tabular-nums">
                      ₹{booking.balance_on_visit_inr}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Status:</span>
                    <span className="font-semibold text-confirmed-fg uppercase">
                      {booking.hold_status}
                    </span>
                  </div>
                </div>
              </div>
            );
          }

          case "worker_unavailable": {
            const alts = alternativesForCard(card);
            return (
              <div
                key={cardId}
                className="rounded-xl bg-conflict-bg border border-conflict-fg/20 p-4 shadow-sm"
              >
                <div className="flex items-center gap-2 mb-2">
                  <AlertCircle size={20} className="text-conflict-fg" />
                  <h4 className="text-sm font-bold text-conflict-fg">
                    {t.worker_unavailable_title}
                  </h4>
                </div>
                <p className="text-sm text-conflict-fg mb-3">{card.reason}</p>
                {alts.length > 0 ? (
                  <div>
                    <h5 className="text-xs font-semibold text-wa-ink dark:text-wa-ink mb-2 uppercase tracking-wide">
                      {t.alternative_workers}
                    </h5>
                    <div className="space-y-2">
                      {alts.map((alt, i) => (
                        <div
                          key={i}
                          className="rounded-lg bg-white dark:bg-wa-surface border border-wa-border dark:border-wa-border p-3"
                        >
                          <div className="flex items-center gap-2 mb-1">
                            <div
                              className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ${getAvatarColorClass(
                                alt.worker.name
                              )}`}
                            >
                              {buildAvatarInitials(alt.worker.name)}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-semibold text-wa-ink dark:text-wa-ink">
                                {alt.worker.name}
                              </div>
                              <div className="text-xs text-wa-muted dark:text-wa-muted">
                                {formatShortDate(alt.date)} ·{" "}
                                {formatTime12h(alt.slot_time)} · ₹
                                {alt.breakdown.appointment_fee_inr}
                                {alt.kind === "same_worker_next_day"
                                  ? ` · ${t.alt_same_worker}`
                                  : ` · ${t.alt_backup_worker}`}
                              </div>
                            </div>
                            <div
                              className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                                alt.freshness.state === "confirmed_recent"
                                  ? "bg-confirmed-bg text-confirmed-fg"
                                  : "bg-stale-bg text-stale-fg"
                              }`}
                            >
                              {alt.freshness.state === "confirmed_recent"
                                ? t.freshness_confirmed
                                : t.freshness_stale}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-wa-muted dark:text-wa-muted mb-2">
                    {t.no_alternatives}
                  </p>
                )}
                <QuickReplyChips
                  replies={quickRepliesFor(card)}
                  onQuickReply={onQuickReply}
                />
              </div>
            );
          }

          case "slot_conflict": {
            // Parse slot_key to extract date and slot_time
            const slotKeyParts = card.slot_key.split("#");
            const conflictDate = slotKeyParts[1] ?? "";
            const conflictSlotTime = slotKeyParts[2] ?? "";
            return (
              <div
                key={cardId}
                className="rounded-xl bg-conflict-bg border border-conflict-fg/20 p-4 shadow-sm"
              >
                <div className="flex items-center gap-2 mb-3">
                  <AlertCircle size={20} className="text-conflict-fg" />
                  <h4 className="text-sm font-bold text-conflict-fg">
                    {t.conflict_reason}
                  </h4>
                </div>
                <p className="text-sm text-conflict-fg mb-3">{card.reason}</p>
                {card.backup_workers && card.backup_workers.length > 0 && (
                  <div>
                    <h5 className="text-xs font-semibold text-wa-ink dark:text-wa-ink mb-2 uppercase tracking-wide">
                      {t.backup_workers}
                    </h5>
                    <div className="space-y-2">
                      {card.backup_workers.map((backup: any, bidx: number) => (
                        <div
                          key={bidx}
                          className="rounded-lg bg-white dark:bg-wa-surface border border-wa-border dark:border-wa-border p-3"
                        >
                          <div className="flex items-center gap-2 mb-2">
                            <div
                              className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ${getAvatarColorClass(
                                backup.worker.name
                              )}`}
                            >
                              {buildAvatarInitials(backup.worker.name)}
                            </div>
                            <div className="flex-1">
                              <div className="text-sm font-semibold text-wa-ink dark:text-wa-ink">
                                {backup.worker.name}
                              </div>
                              <div className="text-xs text-wa-muted dark:text-wa-muted">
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
                              {backup.freshness.state === "confirmed_recent"
                                ? t.freshness_confirmed
                                : t.freshness_stale}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              onBackupBooking?.(
                                backup.worker.worker_id,
                                backup.worker.hub_id,
                                conflictDate,
                                conflictSlotTime
                              );
                            }}
                            className="w-full mt-2 px-3 py-2 rounded-lg bg-accent text-white font-semibold text-sm hover:bg-accent-hover transition-colors"
                          >
                            {t.book_backup}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <QuickReplyChips
                  replies={quickRepliesFor(card)}
                  onQuickReply={onQuickReply}
                />
              </div>
            );
          }

          case "booking_cancelled": {
            const booking = card.booking;
            return (
              <div
                key={cardId}
                className="rounded-xl bg-conflict-bg border border-conflict-fg/20 p-4 shadow-sm"
              >
                <div className="flex items-center gap-2 mb-3">
                  <AlertCircle size={20} className="text-conflict-fg" />
                  <h4 className="text-sm font-bold text-conflict-fg">
                    {t.booking_cancelled_title}
                  </h4>
                </div>
                <div className="bg-white dark:bg-wa-surface rounded-lg p-3 text-xs text-wa-muted dark:text-wa-muted space-y-1">
                  <div className="flex justify-between">
                    <span>{t.booking_ref}:</span>
                    <span className="font-semibold text-conflict-fg">
                      {booking.booking_id}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Status:</span>
                    <span className="font-semibold text-conflict-fg uppercase">
                      {booking.hold_status}
                    </span>
                  </div>
                  {card.cancelled_at && (
                    <div className="flex justify-between">
                      <span>Cancelled at:</span>
                      <span className="text-conflict-fg">
                        {new Date(card.cancelled_at).toLocaleString("en-IN", { timeZone: "UTC" })}
                      </span>
                    </div>
                  )}
                  {card.cancelled_reason && (
                    <div className="flex justify-between">
                      <span>{t.cancelled_reason_label}:</span>
                      <span className="text-conflict-fg">
                        {card.cancelled_reason}
                      </span>
                    </div>
                  )}
                </div>
                <p className="text-xs text-conflict-fg mt-2">
                  {t.cancel_confirmed}
                </p>
              </div>
            );
          }

          case "booking_rescheduled": {
            const oldBooking = card.old_booking;
            const newBooking = card.new_booking;
            return (
              <div
                key={cardId}
                className="rounded-xl bg-confirmed-bg border border-confirmed-fg/20 p-4 shadow-sm"
              >
                <div className="flex items-center gap-2 mb-3">
                  <CheckCheck size={20} className="text-confirmed-fg" />
                  <h4 className="text-sm font-bold text-confirmed-fg">
                    {t.booking_rescheduled_title}
                  </h4>
                </div>
                <div className="bg-white dark:bg-wa-surface rounded-lg p-3 text-xs text-wa-muted dark:text-wa-muted space-y-1">
                  <div className="flex justify-between">
                    <span>{t.booking_ref}:</span>
                    <span className="font-semibold text-confirmed-fg">
                      {newBooking.booking_id}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t.rescheduled_from_label}:</span>
                    <span className="text-conflict-fg">
                      {formatShortDate(oldBooking.date)} {formatTime12h(oldBooking.slot_time)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t.rescheduled_to_label}:</span>
                    <span className="text-confirmed-fg">
                      {formatShortDate(newBooking.date)} {formatTime12h(newBooking.slot_time)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Status:</span>
                    <span className="font-semibold text-confirmed-fg uppercase">
                      {newBooking.hold_status}
                    </span>
                  </div>
                </div>
                <p className="text-xs text-confirmed-fg mt-2">
                  {t.reschedule_confirmed}
                </p>
              </div>
            );
          }

          case "worker_registration_preview": {
            const draft = card.draft;
            return (
              <div
                key={cardId}
                className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4 shadow-sm"
              >
                <div className="flex items-center gap-2 mb-3">
                  <User size={18} className="text-wa-accent" />
                  <h4 className="text-sm font-bold text-wa-ink dark:text-wa-ink">
                    Worker Registration Preview
                  </h4>
                </div>
                <div className="bg-wa-surface dark:bg-wa-surface rounded-lg p-3 text-xs text-wa-muted dark:text-wa-muted space-y-1">
                  <div className="flex justify-between gap-3">
                    <span>Name:</span>
                    <span className="font-semibold text-wa-ink dark:text-wa-ink text-right">
                      {draft.name}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Kaam:</span>
                    <span className="font-semibold text-wa-ink dark:text-wa-ink text-right">
                      {humanizeCategory(draft.category, lang)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Hub:</span>
                    <span className="font-semibold text-wa-ink dark:text-wa-ink text-right">
                      {draft.hub_name}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>District:</span>
                    <span className="font-semibold text-wa-ink dark:text-wa-ink text-right">
                      {draft.district_name}, {draft.state_name}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Mobile:</span>
                    <span className="font-semibold text-wa-ink dark:text-wa-ink text-right">
                      {draft.contact_masked}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>{t.fee_label}:</span>
                    <span className="font-bold text-wa-ink dark:text-wa-ink tabular-nums">
                      ₹{draft.appointment_fee_inr}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>{t.hold_label}:</span>
                    <span className="font-bold text-wa-ink dark:text-wa-ink tabular-nums">
                      {draft.slot_hold_amount_inr === 0
                        ? t.pay_on_visit
                        : `₹${draft.slot_hold_amount_inr}`}
                    </span>
                  </div>
                  {draft.available_dates.length > 0 && (
                    <div className="flex justify-between gap-3">
                      <span>Dates:</span>
                      <span className="font-semibold text-wa-ink dark:text-wa-ink text-right">
                        {draft.available_dates.join(", ")}
                      </span>
                    </div>
                  )}
                  {draft.available_slots.length > 0 && (
                    <div className="flex justify-between gap-3">
                      <span>Slots:</span>
                      <span className="font-semibold text-wa-ink dark:text-wa-ink text-right">
                        {draft.available_slots
                          .map((slot) => formatTime12h(slot))
                          .join(", ")}
                      </span>
                    </div>
                  )}
                </div>
                {card.similar_hubs.length > 0 && (
                  <div className="mt-3 rounded-lg bg-stale-bg p-3 text-xs text-stale-fg">
                    <div className="font-semibold mb-1">
                      Isi district me milta-julta hub mila:
                    </div>
                    <div>{card.similar_hubs.join(", ")}</div>
                  </div>
                )}
                <p className="text-sm text-wa-ink dark:text-wa-ink mt-3">
                  {card.prompt}
                </p>
                <QuickReplyChips
                  replies={quickRepliesFor(card)}
                  onQuickReply={onQuickReply}
                />
              </div>
            );
          }

          case "worker_registered": {
            const worker = card.worker;
            const hub = card.hub as MarketHub;
            return (
              <div
                key={cardId}
                className="rounded-xl bg-confirmed-bg border border-confirmed-fg/20 p-4 shadow-sm"
              >
                <div className="flex items-center gap-2 mb-2">
                  <CheckCheck size={20} className="text-confirmed-fg" />
                  <h4 className="text-sm font-bold text-confirmed-fg">
                    Registration Confirm Ho Gaya
                  </h4>
                </div>
                <div className="bg-white dark:bg-wa-surface rounded-lg p-3 text-xs text-wa-muted dark:text-wa-muted space-y-1">
                  <div className="flex justify-between gap-3">
                    <span>Worker:</span>
                    <span className="font-semibold text-confirmed-fg text-right">
                      {worker.name} ({worker.worker_id})
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Hub:</span>
                    <span className="font-semibold text-confirmed-fg text-right">
                      {hub.display_name}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Kaam:</span>
                    <span className="font-semibold text-confirmed-fg text-right">
                      {humanizeCategory(worker.category, lang)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>{t.fee_label}:</span>
                    <span className="font-bold text-confirmed-fg text-right tabular-nums">
                      ₹{worker.appointment_fee_inr}
                    </span>
                  </div>
                </div>
              </div>
            );
          }

          case "worker_availability_preview": {
            return (
              <div
                key={cardId}
                className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4 shadow-sm"
              >
                <div className="flex items-center gap-2 mb-3">
                  <AlertCircle size={18} className="text-wa-accent" />
                  <h4 className="text-sm font-bold text-wa-ink dark:text-wa-ink">
                    Availability Change Preview
                  </h4>
                </div>
                <div className="bg-wa-surface dark:bg-wa-surface rounded-lg p-3 text-xs text-wa-muted dark:text-wa-muted space-y-1">
                  <div className="flex justify-between gap-3">
                    <span>Worker:</span>
                    <span className="font-semibold text-wa-ink dark:text-wa-ink text-right">
                      {card.worker_name}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Hub:</span>
                    <span className="font-semibold text-wa-ink dark:text-wa-ink text-right">
                      {card.hub_name}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Status:</span>
                    <span className="font-semibold text-wa-ink dark:text-wa-ink text-right">
                      {card.current_status} → {card.target_status}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Affected bookings:</span>
                    <span className="font-bold text-conflict-fg text-right tabular-nums">
                      {card.affected_active_bookings}
                    </span>
                  </div>
                </div>
                <p className="text-sm text-wa-ink dark:text-wa-ink mt-3">
                  {card.message}
                </p>
                <QuickReplyChips
                  replies={quickRepliesFor(card)}
                  onQuickReply={onQuickReply}
                />
              </div>
            );
          }

          case "worker_availability_updated": {
            const worker = card.worker;
            const hub = card.hub as MarketHub;
            const isUnavailable = card.status === "unavailable_fog_illness";
            return (
              <div
                key={cardId}
                className={`rounded-xl border p-4 shadow-sm ${
                  isUnavailable
                    ? "bg-conflict-bg border-conflict-fg/20"
                    : "bg-confirmed-bg border-confirmed-fg/20"
                }`}
              >
                <div className="flex items-center gap-2 mb-2">
                  {isUnavailable ? (
                    <AlertCircle size={20} className="text-conflict-fg" />
                  ) : (
                    <CheckCheck size={20} className="text-confirmed-fg" />
                  )}
                  <h4
                    className={`text-sm font-bold ${
                      isUnavailable ? "text-conflict-fg" : "text-confirmed-fg"
                    }`}
                  >
                    Availability Update Ho Gayi
                  </h4>
                </div>
                <div className="bg-white dark:bg-wa-surface rounded-lg p-3 text-xs text-wa-muted dark:text-wa-muted space-y-1">
                  <div className="flex justify-between gap-3">
                    <span>Worker:</span>
                    <span className="font-semibold text-wa-ink dark:text-wa-ink text-right">
                      {worker.name}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Hub:</span>
                    <span className="font-semibold text-wa-ink dark:text-wa-ink text-right">
                      {hub.display_name}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Status:</span>
                    <span className="font-semibold text-wa-ink dark:text-wa-ink text-right">
                      {card.status}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Affected bookings:</span>
                    <span className="font-bold text-wa-ink dark:text-wa-ink text-right tabular-nums">
                      {card.affected_active_bookings}
                    </span>
                  </div>
                </div>
                <p className="text-sm text-wa-ink dark:text-wa-ink mt-2">
                  {card.message}
                </p>
              </div>
            );
          }

          default:
            return null;
        }
      })}
    </div>
  );
}

// Browse Worker Card (for in-chat directory view)
type BrowseWorkerCardProps = {
  worker: EnrichedWorker;
  lang: SupportedLang;
  hubs: { hub_id: string; display_name: string }[];
  onSlotClick: (worker_id: string, hub_id: string, date: string, slot_time: string) => void;
};

export function BrowseWorkerCard({
  worker,
  lang,
  hubs,
  onSlotClick,
}: BrowseWorkerCardProps) {
  const t = LOCALES[lang];
  const [imageError, setImageError] = useState(false);

  const dateSlotMap: Record<string, { time: string; booked: boolean }[]> = {};
  worker.locked_slots.forEach((ls) => {
    if (!dateSlotMap[ls.date]) dateSlotMap[ls.date] = [];
    dateSlotMap[ls.date].push({ time: ls.slot_time, booked: true });
  });

  // Add open slots (not locked)
  // This logic would require checking worker.breakdown or card data
  // For simplicity, showing only locked slots as "booked"

  const hasPhoto = worker.profile_photo_url && !imageError;
  const taggedSkills = [
    humanizeCategory(worker.category, lang),
    ...worker.skills.slice(0, 3),
  ];

  return (
    <div className="rounded-lg bg-wa-surface dark:bg-wa-surface border border-wa-border dark:border-wa-border p-3 shadow-sm">
      <div className="flex items-start gap-3 mb-3">
        {hasPhoto ? (
          <img
            src={worker.profile_photo_url}
            alt={worker.name}
            onError={() => setImageError(true)}
            className="w-16 h-16 rounded-full object-cover"
          />
        ) : (
          <div
            className={`w-16 h-16 rounded-full flex items-center justify-center text-lg font-bold ${getAvatarColorClass(
              worker.name
            )}`}
          >
            {buildAvatarInitials(worker.name)}
          </div>
        )}
        <div className="flex-1 min-w-0">
          <div className="font-bold text-base text-wa-ink dark:text-wa-ink">
            {worker.name}
          </div>
          <div className="text-xs text-wa-muted dark:text-wa-muted">
            {worker.hub_display_name}
          </div>
          {worker.experience_years > 0 && (
            <div className="text-xs text-wa-muted dark:text-wa-muted">
              {worker.experience_years} years exp
            </div>
          )}
        </div>
        <div
          className={`px-2 py-0.5 rounded-full text-xs font-bold uppercase ${
            worker.freshness.state === "confirmed_recent"
              ? "bg-confirmed-bg text-confirmed-fg"
              : "bg-stale-bg text-stale-fg"
          }`}
        >
          {worker.freshness.state === "confirmed_recent"
            ? t.freshness_confirmed
            : t.freshness_stale}
        </div>
      </div>
      {taggedSkills.length > 0 && (
        <div className="flex gap-1 flex-wrap mb-3">
          {taggedSkills.map((skill, si) => (
            <span
              key={si}
              className="px-2 py-1 rounded bg-admin-card-muted dark:bg-admin-card-muted text-xs text-admin-muted dark:text-admin-muted"
            >
              {skill}
            </span>
          ))}
        </div>
      )}
      <div className="text-xs text-wa-muted dark:text-wa-muted mb-2 flex gap-3">
        <div>
          {t.fee_label}: <span className="font-bold text-wa-ink dark:text-wa-ink tabular-nums">₹{worker.breakdown.appointment_fee_inr}</span>
        </div>
        <div>
          {worker.breakdown.slot_hold_amount_inr === 0 ? (
            <span className="text-stale-fg">{t.pay_on_visit}</span>
          ) : (
            <>
              {t.hold_label}: <span className="font-bold text-wa-ink dark:text-wa-ink tabular-nums">₹{worker.breakdown.slot_hold_amount_inr}</span>
            </>
          )}
        </div>
      </div>
      <div className="text-xs text-wa-muted dark:text-wa-muted mb-1">
        {t.active_bookings}: {worker.locked_slots.length}
      </div>
      {Object.keys(dateSlotMap).length > 0 && (
        <div className="flex flex-col gap-2 mt-2">
          {Object.entries(dateSlotMap).map(([date, slots]) => (
            <div key={date}>
              <div className="text-xs font-semibold text-wa-muted dark:text-wa-muted mb-1">
                {formatShortDate(date)}
              </div>
              <div className="flex gap-2 flex-wrap">
                {slots.map((s, si) => (
                  <button
                    key={si}
                    type="button"
                    disabled={s.booked}
                    onClick={() =>
                      !s.booked && onSlotClick(worker.worker_id, worker.hub_id, date, s.time)
                    }
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      s.booked
                        ? "bg-admin-card-muted dark:bg-admin-card-muted text-admin-muted dark:text-admin-muted cursor-not-allowed"
                        : "bg-wa-surface dark:bg-wa-panel border border-wa-border dark:border-wa-border text-wa-ink dark:text-wa-ink hover:bg-accent hover:text-white hover:border-accent"
                    }`}
                  >
                    {formatTime12h(s.time)}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Direct Booking Card (for directory view)
type DirectBookingCardProps = {
  hub_id: string;
  worker_id: string;
  date: string;
  slot_time: string;
  worker_name: string;
  hub_name: string;
  fee: number;
  hold: number;
  lang: SupportedLang;
  onConfirm: (
    hub_id: string,
    worker_id: string,
    date: string,
    slot_time: string,
    customer_name: string,
    mobile: string,
    idempotency_key: string
  ) => void;
  onCancel: () => void;
};

export function DirectBookingCard({
  hub_id,
  worker_id,
  date,
  slot_time,
  worker_name,
  hub_name,
  fee,
  hold,
  lang,
  onConfirm,
  onCancel,
}: DirectBookingCardProps) {
  const t = LOCALES[lang];
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [idemKey, setIdemKey] = useState(() => crypto.randomUUID());
  const [showAdvanced, setShowAdvanced] = useState(false);

  return (
    <div className="rounded-xl bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border p-4 shadow-md">
      <h4 className="text-sm font-bold text-wa-ink dark:text-wa-ink mb-3">
        {t.booking_confirm}
      </h4>
      <div className="bg-wa-surface dark:bg-wa-surface rounded-lg p-3 mb-3 text-xs text-wa-muted dark:text-wa-muted space-y-1">
        <div className="flex justify-between">
          <span>Worker:</span>
          <span className="font-semibold text-wa-ink dark:text-wa-ink">{worker_name}</span>
        </div>
        <div className="flex justify-between">
          <span>Hub:</span>
          <span className="font-semibold text-wa-ink dark:text-wa-ink">{hub_name}</span>
        </div>
        <div className="flex justify-between">
          <span>{t.date_label}:</span>
          <span className="font-semibold text-wa-ink dark:text-wa-ink">
            {formatShortDate(date)} {formatTime12h(slot_time)}
          </span>
        </div>
        <div className="flex justify-between">
          <span>{t.fee_label}:</span>
          <span className="font-bold text-wa-ink dark:text-wa-ink tabular-nums">₹{fee}</span>
        </div>
        <div className="flex justify-between">
          <span>{t.hold_label}:</span>
          <span className="font-bold text-wa-ink dark:text-wa-ink tabular-nums">
            {hold === 0 ? t.pay_on_visit : `₹${hold}`}
          </span>
        </div>
        <div className="flex justify-between">
          <span>{t.balance_label}:</span>
          <span className="font-bold text-wa-ink dark:text-wa-ink tabular-nums">₹{fee - hold}</span>
        </div>
      </div>
      <div className="space-y-2 mb-3">
        <input
          type="text"
          placeholder={t.name_placeholder}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-surface dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary"
        />
        <input
          type="tel"
          placeholder={t.mobile_placeholder}
          value={mobile}
          onChange={(e) => setMobile(e.target.value)}
          className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-surface dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary"
        />
      </div>
      <details className="mb-3">
        <summary className="text-xs text-wa-muted dark:text-wa-muted cursor-pointer hover:text-wa-ink dark:hover:text-wa-ink">
          {t.demo_advanced}
        </summary>
        <div className="mt-2 p-2 rounded bg-admin-card-muted dark:bg-admin-card-muted text-xs space-y-1">
          <div className="flex justify-between items-center">
            <span className="text-admin-muted dark:text-admin-muted">
              {t.idempotency_key_label}:
            </span>
            <button
              type="button"
              onClick={() => setIdemKey(crypto.randomUUID())}
              className="px-2 py-1 rounded bg-admin-border dark:bg-admin-border text-admin-text dark:text-admin-text text-xs hover:bg-admin-border-strong dark:hover:bg-admin-border-strong"
            >
              {t.new_key_button}
            </button>
          </div>
          <div className="font-mono text-xs text-admin-muted dark:text-admin-muted break-all">
            {idemKey}
          </div>
        </div>
      </details>
      <div className="text-xs text-wa-muted dark:text-wa-muted mb-3 italic">
        {t.simulated_note}
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 py-2 rounded-lg border border-wa-border dark:border-wa-border text-wa-ink dark:text-wa-ink font-semibold text-sm hover:bg-wa-panel dark:hover:bg-wa-panel transition-colors"
        >
          {t.booking_cancel}
        </button>
        <button
          type="button"
          onClick={() => {
            if (!name.trim() || !mobile.trim()) return;
            onConfirm(hub_id, worker_id, date, slot_time, name.trim(), mobile.trim(), idemKey);
          }}
          disabled={!name.trim() || !mobile.trim()}
          className="flex-1 py-2 rounded-lg bg-emerald-600 text-white font-bold text-sm hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          {t.booking_confirm}
        </button>
      </div>
    </div>
  );
}
