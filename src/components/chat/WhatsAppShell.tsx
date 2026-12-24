"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  Mic,
  Send,
  Volume2,
  VolumeX,
  CheckCheck,
  Zap,
  Droplet,
  Hammer,
  Paintbrush,
  HardHat,
  ChevronLeft,
  User,
  MessageCircle,
  Calendar,
} from "lucide-react";
import {
  MessageCards,
  BrowseWorkerCard,
  DirectBookingCard,
  QuickReplyChips,
} from "./MessageCards";
import { WorkerChatFlow } from "./WorkerChatFlow";
import { useVoiceOutput } from "./useVoice";
import { getSttProvider } from "@/lib/voice";
import type { SttProvider } from "@/lib/voice/types";
import {
  formatShortDate,
  formatTime12h,
  humanizeCategory,
  buildAvatarInitials,
  getAvatarColorClass,
  getHubDisplayName,
  type SupportedLang,
  LANG_LABELS,
  LOCALES,
} from "./locales";
import type {
  HubsResponse,
  WorkersResponse,
  EnrichedWorker,
  MarketHub,
  ChatResponse,
  ToolTraceItem,
  AgentUiCard,
} from "@/components/ui-types";

type Mode = "customer" | "worker";
type CustomerThread = "ai" | "browse" | string; // string = booking_id for mini-threads
const STT_LANGUAGES: Record<SupportedLang, string> = {
  hinglish: "hi-IN",
  hi: "hi-IN",
  bho: "hi-IN",
  en: "en-IN",
};

async function queryMicrophonePermission(): Promise<PermissionState | null> {
  try {
    if (
      typeof navigator === "undefined" ||
      !navigator.permissions ||
      typeof navigator.permissions.query !== "function"
    ) {
      return null;
    }
    const status = await navigator.permissions.query({
      name: "microphone" as PermissionName,
    });
    return status.state;
  } catch {
    return null;
  }
}

type ChatMessage = {
  role: "user" | "assistant";
  text: string;
  cards?: AgentUiCard[];
  trace?: ToolTraceItem[];
  timestamp?: string;
};

type BookingMiniThread = {
  booking_id: string;
  worker_name: string;
  hub_name: string;
  date: string;
  slot_time: string;
  fee: number;
};

type AuthSession = {
  authenticated: boolean;
  mobile: string | null;
};

const API_ERROR_MSG = (d: unknown) =>
  (d as { message?: string; error?: string })?.message ??
  (d as { message?: string; error?: string })?.error ??
  "Request failed";

function maskMobileNumber(mobile: string): string {
  if (mobile.length < 7) return "*".repeat(mobile.length);
  return `${mobile.slice(0, 2)}${"*".repeat(mobile.length - 6)}${mobile.slice(-4)}`;
}

type WhatsAppShellProps = {
  initialMode: Mode;
};

export default function WhatsAppShell({ initialMode }: WhatsAppShellProps) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [lang, setLang] = useState<SupportedLang>("hinglish");
  const [hubs, setHubs] = useState<MarketHub[]>([]);
  const [workers, setWorkers] = useState<EnrichedWorker[]>([]);
  const [backendMode, setBackendMode] = useState<string>("unknown");
  const [raceDemoTarget, setRaceDemoTarget] = useState<{
    hub_id: string;
    worker_id: string;
    date: string;
    slot_time: string;
  } | null>(null);

  // Customer state
  const [customerThread, setCustomerThread] = useState<CustomerThread>("ai");
  const [aiMessages, setAiMessages] = useState<ChatMessage[]>([]);
  const [workerMessages, setWorkerMessages] = useState<ChatMessage[]>([]);
  const [workerView, setWorkerView] = useState<"ai" | "direct">("ai");
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [bookingMiniThreads, setBookingMiniThreads] = useState<BookingMiniThread[]>([]);

  // Browse state
  const [selectedHubId, setSelectedHubId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [directBookingSlot, setDirectBookingSlot] = useState<{
    hub_id: string;
    worker_id: string;
    date: string;
    slot_time: string;
    worker_name: string;
    hub_name: string;
    fee: number;
    hold: number;
  } | null>(null);

  // Booking result state
  const [bookingResult, setBookingResult] = useState<any>(null);

  // Mobile sidebar
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);
  const [authSession, setAuthSession] = useState<AuthSession>({
    authenticated: false,
    mobile: null,
  });
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [otpStep, setOtpStep] = useState<"mobile" | "otp">("mobile");
  const [loginMobile, setLoginMobile] = useState("");
  const [loginOtp, setLoginOtp] = useState("");
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [logoutLoading, setLogoutLoading] = useState(false);
  const [logoutError, setLogoutError] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const sttProviderRef = useRef<SttProvider | null>(null);
  const voiceInputBaseRef = useRef("");
  const [micSupported, setMicSupported] = useState<boolean | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceHint, setVoiceHint] = useState<string | null>(null);
  const [micErrorCode, setMicErrorCode] = useState<string | null>(null);
  const [micPermissionDenied, setMicPermissionDenied] = useState(false);
  const [showMicNudge, setShowMicNudge] = useState(false);
  const nudgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const closeOtpModal = useCallback(() => {
    setShowOtpModal(false);
    setOtpStep("mobile");
    setLoginOtp("");
    setDevOtp(null);
    setAuthError(null);
  }, []);

  const t = LOCALES[lang];
  const { ttsSupported, speakingId, speak, stopSpeaking } = useVoiceOutput();

  useEffect(() => {
    const provider = getSttProvider();
    sttProviderRef.current = provider;
    setMicSupported(provider.isSupported());
    return () => {
      provider.stop();
      sttProviderRef.current = null;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (nudgeTimerRef.current) clearTimeout(nudgeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!micPermissionDenied) return;
    let active = true;
    let permissionStatus: PermissionStatus | null = null;
    const syncFromState = (state: PermissionState | null) => {
      if (active && state !== null && state !== "denied") {
        setMicPermissionDenied(false);
      }
    };
    const attach = async () => {
      try {
        if (
          typeof navigator === "undefined" ||
          !navigator.permissions ||
          typeof navigator.permissions.query !== "function"
        ) {
          return;
        }
        const status = await navigator.permissions.query({
          name: "microphone" as PermissionName,
        });
        if (!active) return;
        permissionStatus = status;
        syncFromState(status.state);
        status.onchange = () => syncFromState(status.state);
      } catch {
        // Permission API unavailable; keep the card until retry.
      }
    };
    const onFocus = () => {
      void queryMicrophonePermission().then(syncFromState);
    };
    void attach();
    if (typeof window !== "undefined") {
      window.addEventListener("focus", onFocus);
    }
    return () => {
      active = false;
      if (permissionStatus) permissionStatus.onchange = null;
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", onFocus);
      }
    };
  }, [micPermissionDenied]);

  const clearMicNudge = () => {
    if (nudgeTimerRef.current) {
      clearTimeout(nudgeTimerRef.current);
      nudgeTimerRef.current = null;
    }
    setShowMicNudge(false);
  };

  const showMicNudgeHint = () => {
    setShowMicNudge(true);
    if (nudgeTimerRef.current) clearTimeout(nudgeTimerRef.current);
    nudgeTimerRef.current = setTimeout(() => {
      setShowMicNudge(false);
      nudgeTimerRef.current = null;
    }, 8000);
  };

  const micPermissionHelpText = `${t.mic_denied_title}. ${t.mic_denied_step_1}. ${t.mic_denied_step_2}`;

  const showMicPermissionCard = () => {
    clearMicNudge();
    setVoiceHint(null);
    setMicErrorCode(null);
    setMicPermissionDenied(true);
    if (mode === "worker" && autoSpeak && ttsSupported) {
      speak("mic_permission_help", micPermissionHelpText);
    }
  };

  const startMic = () => {
    const provider = sttProviderRef.current;
    if (!provider || listening) return;
    if (!provider.isSupported()) {
      setVoiceHint(t.mic_chrome_hint);
      return;
    }

    voiceInputBaseRef.current = chatInput.trim();
    setVoiceHint(null);
    setMicErrorCode(null);
    setListening(true);
    let hadError = false;
    provider.start({
      lang: STT_LANGUAGES[lang],
      onResult: (transcript) => {
        hadError = false;
        clearMicNudge();
        setVoiceHint(null);
        setMicErrorCode(null);
        setChatInput(
          [voiceInputBaseRef.current, transcript].filter(Boolean).join(" "),
        );
      },
      onError: (error) => {
        hadError = true;
        setListening(false);
        clearMicNudge();
        if (error === "not-allowed" || error === "service-not-allowed") {
          showMicPermissionCard();
          return;
        }
        let hint = t.mic_transcription_hint;
        if (error === "no-speech") {
          hint = t.mic_no_speech_hint;
        } else if (error === "audio-capture") {
          hint = t.mic_no_device_hint;
        } else if (error === "network") {
          hint = t.mic_network_hint;
        }
        setMicErrorCode(error);
        setVoiceHint(hint);
      },
      onEnd: () => {
        setListening(false);
        if (!hadError) {
          setVoiceHint(null);
          setMicErrorCode(null);
        }
      },
    });
  };

  const handleMicTap = async () => {
    if (listening) {
      stopMic();
      return;
    }
    const provider = sttProviderRef.current;
    if (!provider) return;
    if (!provider.isSupported()) {
      setVoiceHint(t.mic_chrome_hint);
      return;
    }

    const permission = await queryMicrophonePermission();
    if (permission === "denied") {
      showMicPermissionCard();
      return;
    }
    setMicPermissionDenied(false);
    setMicErrorCode(null);
    if (permission === "prompt") {
      showMicNudgeHint();
    } else {
      clearMicNudge();
    }
    startMic();
  };

  const retryMicPermission = () => {
    setMicPermissionDenied(false);
    clearMicNudge();
    setVoiceHint(null);
    setMicErrorCode(null);
    if (speakingId === "mic_permission_help") stopSpeaking();
    void handleMicTap();
  };

  const speakMicPermissionHelp = () => {
    if (!ttsSupported) return;
    if (speakingId === "mic_permission_help") {
      stopSpeaking();
      return;
    }
    speak("mic_permission_help", micPermissionHelpText);
  };

  const stopMic = () => {
    clearMicNudge();
    setVoiceHint(null);
    setMicErrorCode(null);
    sttProviderRef.current?.stop();
    setListening(false);
  };

  const fetchHubsWorkers = useCallback(async () => {
    try {
      const [hubRes, workerRes] = await Promise.all([
        fetch("/api/hubs", { cache: "no-store" }),
        fetch("/api/workers", { cache: "no-store" }),
      ]);
      const hubData = (await hubRes.json()) as HubsResponse;
      setHubs(hubData.hubs);
      setBackendMode(hubData.backend_mode);
      setRaceDemoTarget(hubData.race_demo_target ?? null);

      const workerData = (await workerRes.json()) as WorkersResponse;
      setWorkers(Array.isArray(workerData?.workers) ? workerData.workers : []);
    } catch (err) {
      console.error("Failed to fetch hubs/workers", err);
    }
  }, []);

  useEffect(() => {
    fetchHubsWorkers();
  }, [fetchHubsWorkers]);

  useEffect(() => {
    let active = true;
    const fetchSession = async () => {
      try {
        const response = await fetch("/api/auth/me", { cache: "no-store" });
        if (!response.ok) throw new Error(`Session request failed (${response.status})`);
        const data = (await response.json()) as Partial<AuthSession>;
        if (!active) return;

        const mobile = typeof data.mobile === "string" ? data.mobile : null;
        const authenticated = data.authenticated === true && mobile !== null;
        setAuthSession({
          authenticated,
          mobile: authenticated ? mobile : null,
        });
      } catch (error) {
        if (active) console.error("Failed to fetch auth session", error);
      }
    };

    void fetchSession();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!showOtpModal) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeOtpModal();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showOtpModal, closeOtpModal]);

  useEffect(() => {
    const handleReset = () => {
      fetchHubsWorkers();
      setAiMessages([]);
      setWorkerMessages([]);
      setBookingMiniThreads([]);
      setBookingResult(null);
      setDirectBookingSlot(null);
      setChatError(null);
    };
    window.addEventListener("chowksetu:reset", handleReset);
    return () => window.removeEventListener("chowksetu:reset", handleReset);
  }, [fetchHubsWorkers]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [aiMessages, workerMessages, customerThread, mode]);

  // Initialize AI welcome message
  useEffect(() => {
    if (aiMessages.length === 0 && customerThread === "ai") {
      setAiMessages([
        {
          role: "assistant",
          text: t.greeting_customer,
          timestamp: new Date().toISOString(),
        },
      ]);
    }
  }, [customerThread, aiMessages.length, t.greeting_customer]);

  useEffect(() => {
    if (mode !== "worker") return;

    if (workerMessages.length === 0) {
      setWorkerMessages([
        {
          role: "assistant",
          text: t.greeting_worker,
          timestamp: new Date().toISOString(),
        },
      ]);
    } else if (
      workerMessages.length === 1 &&
      workerMessages[0].role === "assistant" &&
      workerMessages[0].text !== t.greeting_worker
    ) {
      setWorkerMessages([
        {
          ...workerMessages[0],
          text: t.greeting_worker,
        },
      ]);
    }
  }, [mode, workerMessages, t.greeting_worker]);

  const activeMessages = mode === "worker" ? workerMessages : aiMessages;

  const sendChatMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || chatLoading) return;

    const outgoingMode = mode;
    const currentMessages =
      outgoingMode === "worker" ? workerMessages : aiMessages;
    const setCurrentMessages =
      outgoingMode === "worker" ? setWorkerMessages : setAiMessages;

    const userMsg: ChatMessage = {
      role: "user",
      text: trimmed,
      timestamp: new Date().toISOString(),
    };
    setCurrentMessages((prev) => [...prev, userMsg]);
    setChatInput("");
    setChatError(null);
    setChatLoading(true);

    const history = currentMessages
      .map((m) => ({ role: m.role, text: m.text }))
      .slice(-16);
    history.push({ role: "user", text: trimmed });

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 50000);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: trimmed,
          history,
          ui_language: lang,
          mode: outgoingMode,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        if (res.status === 503) {
          setChatError(
            "AI service unavailable (503). Set GEMINI_API_KEY in .env.local or try direct booking."
          );
        } else {
          const data = await res.json();
          setChatError(API_ERROR_MSG(data));
        }
        setChatLoading(false);
        return;
      }

      const data = (await res.json()) as ChatResponse;

      // Hide any booking_preview cards when a booking_confirmed is present
      // in the same turn (redundant editable preview after confirmation).
      const cards = data.ui_cards.filter(
        (card) =>
          !(card.type === "booking_preview" &&
            data.ui_cards.some((c) => c.type === "booking_confirmed"))
      );

      setCurrentMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: data.reply,
          cards,
          trace: data.tool_trace,
          timestamp: new Date().toISOString(),
        },
      ]);
      if (outgoingMode === "worker" && autoSpeak) {
        speak(`msg_${currentMessages.length + 1}`, data.reply);
      }

      if (
        cards.some(
          (card) =>
            card.type === "worker_registered" ||
            card.type === "worker_availability_updated",
        )
      ) {
        fetchHubsWorkers();
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setChatError("The assistant took too long to respond. Please try again or use direct booking.");
      } else {
        setChatError("Network error while contacting assistant.");
      }
    } finally {
      clearTimeout(timeoutId);
      setChatLoading(false);
    }
  };

  const handleChatSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendChatMessage(chatInput);
  };

  const handleQuickReply = async (message: string) => {
    await sendChatMessage(message);
  };

  const handleBookingFromCard = async (
    hub_id: string,
    worker_id: string,
    date: string,
    slot_time: string,
    customer_name: string,
    mobile: string,
    idempotency_key: string
  ) => {
    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hub_id,
          worker_id,
          date,
          slot_time,
          customer_name,
          mobile,
          idempotency_key,
        }),
      });

      const data = await res.json();

      if (res.status === 201 || res.status === 200) {
        // Success or idempotent replay
        const worker = workers.find((w) => w.worker_id === worker_id);
        const hub = hubs.find((h) => h.hub_id === hub_id);
        if (worker && hub && data.booking) {
          const miniThread: BookingMiniThread = {
            booking_id: data.booking.booking_id,
            worker_name: worker.name,
            hub_name: hub.display_name,
            date,
            slot_time,
            fee: data.booking.appointment_fee_inr,
          };
          setBookingMiniThreads((prev) => {
            const exists = prev.find((bt) => bt.booking_id === miniThread.booking_id);
            return exists ? prev : [...prev, miniThread];
          });
        }
        setBookingResult(data);
        // Add success card to AI chat (using minimal required fields for type safety)
        const confirmCard: AgentUiCard = {
          type: "booking_confirmed",
          booking: data.booking,
          breakdown: {
            appointment_fee_inr: data.booking.appointment_fee_inr,
            slot_hold_amount_inr: data.booking.slot_hold_amount_inr,
            balance_on_visit_inr: data.booking.balance_on_visit_inr,
            payment_mode: data.booking.slot_hold_amount_inr === 0 ? "pay_full_on_visit" : "partial_hold",
          },
          is_replay: res.status === 200,
        };
        setAiMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            text: res.status === 200 ? t.replay_badge : "Booking confirmed!",
            cards: [confirmCard],
            timestamp: new Date().toISOString(),
          },
        ]);
      } else if (res.status === 409 && data.backup_workers) {
        // Slot conflict (note: slot_conflict card doesn't have date/slot_time fields in the type, they're parsed from slot_key)
        const conflictCard: AgentUiCard = {
          type: "slot_conflict",
          slot_key: data.slot_key || `${worker_id}#${date}#${slot_time}`,
          reason: data.reason || t.conflict_reason,
          existing_created_at: data.existing_created_at || null,
          backup_workers: data.backup_workers,
        };
        setAiMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            text: data.reason || t.conflict_reason,
            cards: [conflictCard],
            timestamp: new Date().toISOString(),
          },
        ]);
      } else {
        setChatError(API_ERROR_MSG(data));
      }
    } catch {
      setChatError("Network error during booking.");
    }
  };

  const handleBackupBooking = (worker_id: string, hub_id: string, date: string, slot_time: string) => {
    // Trigger prefill for backup worker
    setChatInput(`Book ${worker_id} at ${date} ${slot_time}`);
  };

  const confirmedSlotKeys = new Set(
    aiMessages.flatMap((message) =>
      (message.cards ?? []).flatMap((card) =>
        card.type === "booking_confirmed" ? [card.booking.slot_key] : []
      )
    )
  );

  const handleCancelBooking = (booking_id: string, mobile: string, reason?: string) => {
    setChatInput(`Cancel booking ${booking_id} with mobile ${mobile}${reason ? ` reason: ${reason}` : ""}`);
  };

  const handleRescheduleBooking = (booking_id: string, mobile: string, date: string, slot_time: string) => {
    setChatInput(`Reschedule booking ${booking_id} mobile ${mobile} to ${date} ${slot_time}`);
  };

  const handlePrefillFromBrowse = (
    worker_id: string,
    hub_id: string,
    date: string,
    slot_time: string
  ) => {
    const worker = workers.find((w) => w.worker_id === worker_id);
    const hub = hubs.find((h) => h.hub_id === hub_id);
    if (!worker || !hub) return;

    setDirectBookingSlot({
      hub_id,
      worker_id,
      date,
      slot_time,
      worker_name: worker.name,
      hub_name: hub.display_name,
      fee: worker.breakdown.appointment_fee_inr,
      hold: worker.breakdown.slot_hold_amount_inr,
    });
  };

  const handleDirectBookingConfirm = async (
    hub_id: string,
    worker_id: string,
    date: string,
    slot_time: string,
    customer_name: string,
    mobile: string,
    idempotency_key: string
  ) => {
    await handleBookingFromCard(
      hub_id,
      worker_id,
      date,
      slot_time,
      customer_name,
      mobile,
      idempotency_key
    );
    setDirectBookingSlot(null);
  };

  const handleWorkerRegister = async (data: any) => {
    try {
      const res = await fetch("/api/workers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const result = await res.json();
      if (!res.ok) {
        if (res.status === 409 && result.status === "similar_hub_found") {
          return {
            success: false,
            suggestions: result.suggestions,
            normalized_hub_id: result.normalized_hub_id,
          };
        }
        return { success: false, error: API_ERROR_MSG(result) };
      }
      await fetchHubsWorkers();
      return { success: true };
    } catch {
      return { success: false, error: "Network error during registration." };
    }
  };

  const handleWorkerUnavailable = async (worker_id: string, hub_id: string, reason: string) => {
    try {
      const now = new Date();
      const istMs = now.getTime() + 5 * 60 * 60 * 1000 + 30 * 60 * 1000;
      const ist = new Date(istMs);
      const pad = (n: number) => String(n).padStart(2, "0");
      const today = `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}`;
      const res = await fetch("/api/workers/unavailable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hub_id, worker_id, reason, date: today }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      await fetchHubsWorkers();
      return data;
    } catch {
      return null;
    }
  };

  const handleDemoSlotClick = () => {
    if (!raceDemoTarget) return;
    setMode("customer");
    setCustomerThread("ai");
    const worker = workers.find(
      (w) => w.worker_id === raceDemoTarget.worker_id && w.hub_id === raceDemoTarget.hub_id
    );
    const hub = hubs.find((h) => h.hub_id === raceDemoTarget.hub_id);
    if (!worker || !hub) return;

    // Prefill with demo slot
    setDirectBookingSlot({
      hub_id: hub.hub_id,
      worker_id: worker.worker_id,
      date: raceDemoTarget.date,
      slot_time: raceDemoTarget.slot_time,
      worker_name: worker.name,
      hub_name: hub.display_name,
      fee: worker.breakdown.appointment_fee_inr,
      hold: worker.breakdown.slot_hold_amount_inr,
    });
    setCustomerThread("browse");
    setShowMobileSidebar(false);
  };

  const filteredWorkers = (workers ?? []).filter((w) => {
    if (selectedHubId && w.hub_id !== selectedHubId) return false;
    if (selectedCategory && w.category !== selectedCategory) return false;
    return true;
  });

  const categories = ["electrician", "plumber", "carpenter", "painter", "labour_helper"];
  const CATEGORY_ICONS: Record<string, any> = {
    electrician: Zap,
    plumber: Droplet,
    carpenter: Hammer,
    painter: Paintbrush,
    labour_helper: HardHat,
  };

  const hasRaceDemo = raceDemoTarget && workers.some(
    (w) => w.worker_id === raceDemoTarget.worker_id && w.hub_id === raceDemoTarget.hub_id
  );

  const openOtpModal = () => {
    setLoginMobile("");
    setLoginOtp("");
    setDevOtp(null);
    setAuthError(null);
    setOtpStep("mobile");
    setShowOtpModal(true);
  };

  const handleRequestOtp = async (event: React.FormEvent) => {
    event.preventDefault();
    setAuthError(null);
    if (!/^[6-9]\d{9}$/.test(loginMobile)) {
      setAuthError("Enter a valid 10-digit Indian mobile number starting with 6-9.");
      return;
    }

    setAuthLoading(true);
    try {
      const response = await fetch("/api/auth/request-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mobile: loginMobile }),
      });
      const data = await response.json();
      if (!response.ok) {
        setAuthError(
          response.status === 429
            ? "Too many requests. Please wait before requesting another OTP."
            : API_ERROR_MSG(data),
        );
        return;
      }

      setDevOtp(typeof data.dev_otp === "string" ? data.dev_otp : null);
      setOtpStep("otp");
    } catch {
      setAuthError("Could not request an OTP. Check your connection and try again.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleVerifyOtp = async (event: React.FormEvent) => {
    event.preventDefault();
    setAuthError(null);
    if (!/^\d{6}$/.test(loginOtp)) {
      setAuthError("Enter the 6-digit OTP.");
      return;
    }

    setAuthLoading(true);
    try {
      const response = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mobile: loginMobile, otp: loginOtp }),
      });
      const data = await response.json();
      if (!response.ok) {
        setAuthError(
          response.status === 429
            ? "Too many attempts. Please wait before trying again."
            : response.status === 401
            ? "That OTP is incorrect or expired. Check it or request another OTP."
            : API_ERROR_MSG(data),
        );
        return;
      }

      setAuthSession({
        authenticated: true,
        mobile: typeof data.mobile === "string" ? data.mobile : loginMobile,
      });
      setLogoutError(false);
      closeOtpModal();
    } catch {
      setAuthError("Could not verify the OTP. Check your connection and try again.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    setLogoutLoading(true);
    setLogoutError(false);
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error(`Logout failed (${response.status})`);
      setAuthSession({ authenticated: false, mobile: null });
      setWorkerMessages([]);
      setAiMessages([]);
      setChatError(null);
    } catch (error) {
      console.error("Failed to log out", error);
      setLogoutError(true);
    } finally {
      setLogoutLoading(false);
    }
  };

  const threadTitle =
    mode === "worker"
      ? t.worker_sahayak
      : customerThread === "ai"
      ? t.chowksetu_ai
      : customerThread === "browse"
      ? t.mistri_dekho
      : bookingMiniThreads.find((bt) => bt.booking_id === customerThread)?.worker_name ?? "Booking";

  const statusLabel =
    backendMode === "memory" ? t.status_memory : backendMode === "dynamodb" ? t.status_live : t.status_unconfigured;

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] bg-wa-canvas dark:bg-wa-canvas overflow-hidden">
      {/* Left Sidebar - Desktop */}
      <aside className="hidden lg:flex flex-col w-80 bg-wa-panel dark:bg-wa-panel border-r border-wa-border dark:border-wa-border">
        {/* Mode & Lang */}
        <div className="p-4 border-b border-wa-border dark:border-wa-border space-y-3">
          {/* Mode Switch */}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setMode("customer")}
              className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${
                mode === "customer"
                  ? "bg-wa-accent text-white"
                  : "bg-wa-surface dark:bg-wa-surface text-wa-ink dark:text-wa-ink hover:bg-wa-surface/80"
              }`}
            >
              Customer
            </button>
            <button
              type="button"
              onClick={() => setMode("worker")}
              className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${
                mode === "worker"
                  ? "bg-wa-accent text-white"
                  : "bg-wa-surface dark:bg-wa-surface text-wa-ink dark:text-wa-ink hover:bg-wa-surface/80"
              }`}
            >
              Worker
            </button>
          </div>

          {/* Language Pills */}
          <div className="flex gap-2 flex-wrap">
            {(Object.keys(LANG_LABELS) as SupportedLang[]).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLang(l)}
                className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                  lang === l
                    ? "bg-primary text-white"
                    : "bg-wa-surface dark:bg-wa-surface text-wa-muted dark:text-wa-muted hover:bg-admin-hover dark:hover:bg-admin-hover"
                }`}
              >
                {LANG_LABELS[l]}
              </button>
            ))}
          </div>
        </div>

        {/* Thread List */}
        <div className="flex-1 overflow-y-auto">
          {mode === "customer" && (
            <>
              <button
                type="button"
                onClick={() => setCustomerThread("ai")}
                className={`w-full p-3 text-left hover:bg-wa-surface dark:hover:bg-wa-surface transition-colors border-b border-wa-border dark:border-wa-border ${
                  customerThread === "ai" ? "bg-wa-surface dark:bg-wa-surface" : ""
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-wa-accent flex items-center justify-center">
                    <MessageCircle size={20} className="text-white" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-sm text-wa-ink dark:text-wa-ink">
                      {t.chowksetu_ai}
                    </div>
                    <div className="text-xs text-wa-muted dark:text-wa-muted truncate">
                      {t.greeting_customer.slice(0, 40)}...
                    </div>
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setCustomerThread("browse")}
                className={`w-full p-3 text-left hover:bg-wa-surface dark:hover:bg-wa-surface transition-colors border-b border-wa-border dark:border-wa-border ${
                  customerThread === "browse" ? "bg-wa-surface dark:bg-wa-surface" : ""
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-accent flex items-center justify-center">
                    <User size={20} className="text-white" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-sm text-wa-ink dark:text-wa-ink">
                      {t.mistri_dekho}
                    </div>
                    <div className="text-xs text-wa-muted dark:text-wa-muted">Direct booking</div>
                  </div>
                </div>
              </button>

              {bookingMiniThreads.map((bt) => (
                <button
                  key={bt.booking_id}
                  type="button"
                  onClick={() => setCustomerThread(bt.booking_id)}
                  className={`w-full p-3 text-left hover:bg-wa-surface dark:hover:bg-wa-surface transition-colors border-b border-wa-border dark:border-wa-border ${
                    customerThread === bt.booking_id ? "bg-wa-surface dark:bg-wa-surface" : ""
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold ${getAvatarColorClass(
                        bt.worker_name
                      )}`}
                    >
                      {buildAvatarInitials(bt.worker_name)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-sm text-wa-ink dark:text-wa-ink truncate">
                        {bt.worker_name}
                      </div>
                      <div className="text-xs text-wa-muted dark:text-wa-muted truncate">
                        {formatShortDate(bt.date)} {formatTime12h(bt.slot_time)}
                      </div>
                    </div>
                  </div>
                </button>
              ))}
            </>
          )}

          {mode === "worker" && (
            <button
              type="button"
              className="w-full p-3 text-left bg-wa-surface dark:bg-wa-surface border-b border-wa-border dark:border-wa-border"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-primary flex items-center justify-center">
                  <User size={20} className="text-white" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-sm text-wa-ink dark:text-wa-ink">
                    {t.worker_sahayak}
                  </div>
                  <div className="text-xs text-wa-muted dark:text-wa-muted">{t.greeting_worker}</div>
                </div>
              </div>
            </button>
          )}
        </div>

        {/* Bottom Utility */}
        <div className="p-3 border-t border-wa-border dark:border-wa-border space-y-2">
          <a
            href="/admin"
            className="block text-center py-2 rounded-lg bg-admin-card dark:bg-admin-card text-admin-text dark:text-admin-text text-sm font-semibold hover:bg-admin-hover dark:hover:bg-admin-hover transition-colors border border-admin-border dark:border-admin-border"
          >
            {t.admin_link}
          </a>
          {hasRaceDemo && (
            <button
              type="button"
              onClick={handleDemoSlotClick}
              className="w-full py-2 rounded-lg bg-stale-bg text-stale-fg text-sm font-semibold hover:bg-stale-fg hover:text-white transition-colors"
            >
              {t.demo_slot_label}
            </button>
          )}
        </div>
      </aside>

      {/* Main Chat Area */}
      <main className="flex-1 flex min-w-0 flex-col">
        {/* Compact top strip (mobile / narrow): sidebar toggle, Demo Slot, and auth */}
        <header className="min-h-10 bg-wa-panel dark:bg-wa-panel border-b border-wa-border dark:border-wa-border flex items-center justify-between gap-2 px-2 py-1">
          <button
            type="button"
            onClick={() => setShowMobileSidebar(true)}
            className="lg:hidden shrink-0 p-1.5 rounded-lg hover:bg-wa-surface dark:hover:bg-wa-surface"
          >
            <ChevronLeft size={18} className="text-wa-ink dark:text-wa-ink" />
          </button>
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
            {mode === "worker" && (
              <button
                type="button"
                aria-pressed={autoSpeak}
                disabled={!ttsSupported}
                onClick={() => setAutoSpeak((enabled) => !enabled)}
                className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2 py-1 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                  autoSpeak
                    ? "border-emerald-500/40 bg-emerald-500/20 text-emerald-300"
                    : "border-wa-border bg-wa-surface text-wa-muted hover:text-wa-ink dark:border-wa-border"
                }`}
                title={ttsSupported ? t.auto_speak_title : t.tts_unsupported}
              >
                {autoSpeak ? t.auto_speak_on : t.auto_speak_off}
              </button>
            )}
            {hasRaceDemo && (
              <button
                type="button"
                onClick={handleDemoSlotClick}
                className="lg:hidden max-w-28 truncate px-2 py-1 rounded-full bg-stale-bg text-stale-fg text-xs font-semibold hover:bg-stale-fg hover:text-white transition-colors whitespace-nowrap"
              >
                {t.demo_slot_label}
              </button>
            )}
            {authSession.authenticated && authSession.mobile ? (
              <>
                <span
                  className="max-w-[5.5rem] truncate rounded-full bg-wa-surface dark:bg-wa-surface px-2 py-1 text-xs font-medium text-wa-ink dark:text-wa-ink"
                  title={maskMobileNumber(authSession.mobile)}
                  aria-label={`Signed in as ${maskMobileNumber(authSession.mobile)}`}
                >
                  {maskMobileNumber(authSession.mobile)}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={logoutLoading}
                  className="shrink-0 rounded-full px-2 py-1 text-xs font-semibold text-wa-ink dark:text-wa-ink hover:bg-wa-surface dark:hover:bg-wa-surface disabled:opacity-60"
                >
                  {logoutError ? "Retry logout" : logoutLoading ? "..." : "Logout"}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={openOtpModal}
                className="shrink-0 rounded-full bg-wa-accent px-3 py-1 text-xs font-semibold text-white hover:opacity-90"
              >
                Login
              </button>
            )}
            {logoutError && (
              <span className="sr-only" role="alert">
                Logout failed. Please try again.
              </span>
            )}
          </div>
        </header>

        {/* Messages / Content */}
        <div
          className="flex-1 overflow-y-auto relative"
          style={{
            backgroundImage: `radial-gradient(circle, rgba(0,0,0,0.03) 1px, transparent 1px)`,
            backgroundSize: "20px 20px",
          }}
        >
          <div className="max-w-4xl mx-auto p-4 space-y-3">
            {((mode === "customer" && customerThread === "ai") ||
              (mode === "worker" && workerView === "ai")) && (
              <>
                {/* Customer Welcome State */}
                {mode === "customer" && aiMessages.length <= 1 && (
                  <div className="flex flex-col items-center gap-4 py-8">
                    <div className="text-center mb-4">
                      <h3 className="text-lg font-bold text-wa-ink dark:text-wa-ink mb-2">
                        {t.greeting_customer}
                      </h3>
                    </div>
                    {/* 5 Big Icon Chips */}
                    <div className="flex gap-3 flex-wrap justify-center">
                      {Object.entries(CATEGORY_ICONS).slice(0, 5).map(([cat, Icon]) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setChatInput(humanizeCategory(cat, lang))}
                          className="flex flex-col items-center gap-2 px-4 py-3 rounded-xl bg-wa-surface dark:bg-wa-incoming border border-wa-border dark:border-wa-border hover:bg-wa-accent hover:text-white hover:border-wa-accent transition-all shadow-sm"
                        >
                          <Icon size={28} />
                          <span className="text-xs font-semibold">
                            {humanizeCategory(cat, lang)}
                          </span>
                        </button>
                      ))}
                    </div>
                    {/* Quick Prompt Chips */}
                    <div className="flex gap-2 flex-wrap justify-center max-w-md">
                      {["Bijli mistri chahiye", "Pani ka kaam", "Shaadi ke liye worker"].map(
                        (prompt) => (
                          <button
                            key={prompt}
                            type="button"
                            onClick={() => setChatInput(prompt)}
                            className="px-3 py-2 rounded-lg bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border text-xs font-medium text-wa-ink dark:text-wa-ink hover:bg-wa-panel dark:hover:bg-wa-panel transition-colors"
                          >
                            {prompt}
                          </button>
                        )
                      )}
                    </div>
                  </div>
                )}

                {/* Worker Welcome State */}
                {mode === "worker" && workerView === "ai" && workerMessages.length <= 1 && (
                  <div className="flex flex-col items-center gap-4 py-6">
                    <div className="text-center">
                      <h3 className="text-lg font-bold text-wa-ink dark:text-wa-ink mb-2">
                        {t.greeting_worker}
                      </h3>
                    </div>
                    <QuickReplyChips
                      replies={[
                        {
                          label: t.worker_chip_register_label,
                          message: t.worker_chip_register_msg,
                        },
                        {
                          label: t.worker_chip_unavailable_label,
                          message: t.worker_chip_unavailable_msg,
                        },
                        {
                          label: t.worker_chip_available_label,
                          message: t.worker_chip_available_msg,
                        },
                      ]}
                      onQuickReply={sendChatMessage}
                    />
                    <QuickReplyChips
                      replies={Object.keys(CATEGORY_ICONS)
                        .slice(0, 5)
                        .map((cat) => ({
                          label: humanizeCategory(cat, lang),
                          message: t.worker_category_prompt(
                            humanizeCategory(cat, lang),
                          ),
                        }))}
                      onQuickReply={sendChatMessage}
                    />
                    <button
                      type="button"
                      onClick={() => setWorkerView("direct")}
                      className="text-xs text-wa-muted dark:text-wa-muted underline"
                    >
                      {t.worker_direct_form}
                    </button>
                  </div>
                )}

                {/* Chat Messages */}
                {activeMessages.map((msg, idx) => {
                  const isUser = msg.role === "user";
                  const msgId = `msg_${idx}`;
                  const visibleCards = (msg.cards ?? []).filter(
                    (card) =>
                      card.type !== "booking_preview" ||
                      !confirmedSlotKeys.has(
                        `${card.worker.worker_id}#${card.date}#${card.slot_time}`
                      )
                  );
                  return (
                    <div
                      key={idx}
                      className={`flex ${isUser ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`max-w-[85%] md:max-w-[70%] rounded-xl p-3 shadow-sm ${
                          isUser
                            ? "bg-wa-outgoing dark:bg-wa-outgoing text-wa-ink dark:text-wa-ink"
                            : "bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border text-wa-ink dark:text-wa-ink"
                        }`}
                      >
                        <div className="text-sm whitespace-pre-wrap break-words">{msg.text}</div>
                        {!isUser && visibleCards.length > 0 && (
                          <div className="mt-3">
                            <MessageCards
                              cards={visibleCards}
                              lang={lang}
                              hubs={hubs}
                              onPrefill={(hub_id, worker_id, date, slot_time) => {
                                const worker = workers.find((w) => w.worker_id === worker_id);
                                const hub = hubs.find((h) => h.hub_id === hub_id);
                                if (!worker || !hub) return;
                                setDirectBookingSlot({
                                  hub_id,
                                  worker_id,
                                  date,
                                  slot_time,
                                  worker_name: worker.name,
                                  hub_name: hub.display_name,
                                  fee: worker.breakdown.appointment_fee_inr,
                                  hold: worker.breakdown.slot_hold_amount_inr,
                                });
                              }}
                              onBookingSubmit={handleBookingFromCard}
                              onBackupBooking={handleBackupBooking}
                              onCancelBooking={handleCancelBooking}
                              onRescheduleBooking={handleRescheduleBooking}
                              onQuickReply={handleQuickReply}
                              cardIdPrefix={msgId}
                            />
                          </div>
                        )}
                        {!isUser && (
                          <div className="flex items-center gap-2 mt-2 text-xs text-wa-muted dark:text-wa-muted">
                            {msg.timestamp && (
                              <span>{new Date(msg.timestamp).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</span>
                            )}
                            {ttsSupported && (
                              <button
                                type="button"
                                onClick={() =>
                                  speakingId === msgId ? stopSpeaking() : speak(msgId, msg.text)
                                }
                                className="p-1 hover:bg-wa-panel dark:hover:bg-wa-panel rounded"
                                title={t.speaker_label}
                              >
                                {speakingId === msgId ? (
                                  <VolumeX size={14} />
                                ) : (
                                  <Volume2 size={14} />
                                )}
                              </button>
                            )}
                          </div>
                        )}
                        {!isUser && msg.trace && msg.trace.length > 0 && (
                          <details className="mt-2">
                            <summary className="text-xs text-wa-muted dark:text-wa-muted cursor-pointer hover:text-wa-ink dark:hover:text-wa-ink">
                              {t.agent_steps} ({msg.trace.length})
                            </summary>
                            <div className="mt-1 space-y-1 text-xs text-wa-muted dark:text-wa-muted">
                              {msg.trace.map((tr, ti) => (
                                <div key={ti} className="border-t border-wa-border dark:border-wa-border pt-1">
                                  <div className="font-semibold text-accent uppercase">
                                    {tr.tool}
                                  </div>
                                  {tr.summary && (
                                    <div className="text-xs whitespace-pre-wrap">
                                      {tr.summary.slice(0, 200)}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </details>
                        )}
                        {isUser && (
                          <div className="flex justify-end items-center gap-1 mt-1 text-xs text-wa-muted dark:text-wa-muted">
                            {msg.timestamp && (
                              <span>{new Date(msg.timestamp).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</span>
                            )}
                            <CheckCheck size={14} />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Typing Indicator */}
                {chatLoading && (
                  <div className="flex justify-start">
                    <div className="bg-wa-incoming dark:bg-wa-incoming border border-wa-border dark:border-wa-border rounded-xl p-3 shadow-sm">
                      <div className="flex gap-1">
                        <span className="w-2 h-2 rounded-full bg-wa-muted animate-bounce"></span>
                        <span className="w-2 h-2 rounded-full bg-wa-muted animate-bounce [animation-delay:0.2s]"></span>
                        <span className="w-2 h-2 rounded-full bg-wa-muted animate-bounce [animation-delay:0.4s]"></span>
                      </div>
                    </div>
                  </div>
                )}

                {/* 503 Error Card */}
                {chatError && (
                  <div className="flex justify-start">
                    <div className="max-w-[85%] md:max-w-[70%] bg-conflict-bg border border-conflict-fg/20 rounded-xl p-3 shadow-sm">
                      <div className="text-sm text-conflict-fg mb-2">{chatError}</div>
                      <button
                        type="button"
                        onClick={() => {
                          setCustomerThread("browse");
                          setChatError(null);
                        }}
                        className="w-full py-2 rounded-lg bg-accent text-white font-semibold text-sm hover:bg-accent-hover transition-colors"
                      >
                        {t.direct_book_fallback}
                      </button>
                    </div>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </>
            )}

            {mode === "customer" && customerThread === "browse" && (
              <div className="space-y-4">
                {/* Hub & Category Filters */}
                <div className="bg-wa-surface dark:bg-wa-surface rounded-xl border border-wa-border dark:border-wa-border p-4 shadow-sm">
                  <div className="space-y-3">
                    <select
                      value={selectedHubId ?? ""}
                      onChange={(e) => setSelectedHubId(e.target.value || null)}
                      className="w-full px-3 py-2 rounded-lg border border-wa-border dark:border-wa-border bg-wa-panel dark:bg-wa-panel text-wa-ink dark:text-wa-ink text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                    >
                      <option value="">{t.all_hubs}</option>
                      {hubs.map((h) => (
                        <option key={h.hub_id} value={h.hub_id}>
                          {h.display_name}
                        </option>
                      ))}
                    </select>
                    <div className="flex gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setSelectedCategory(null)}
                        className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                          !selectedCategory
                            ? "bg-primary text-white"
                            : "bg-wa-panel dark:bg-wa-panel text-wa-muted dark:text-wa-muted hover:bg-admin-hover dark:hover:bg-admin-hover"
                        }`}
                      >
                        {t.category_all}
                      </button>
                      {categories.map((cat) => {
                        const Icon = CATEGORY_ICONS[cat];
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setSelectedCategory(cat)}
                            className={`flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                              selectedCategory === cat
                                ? "bg-accent text-white"
                                : "bg-wa-panel dark:bg-wa-panel text-wa-muted dark:text-wa-muted hover:bg-admin-hover dark:hover:bg-admin-hover"
                            }`}
                          >
                            <Icon size={12} />
                            {humanizeCategory(cat, lang)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Direct Booking Card */}
                {directBookingSlot && (
                  <DirectBookingCard
                    {...directBookingSlot}
                    lang={lang}
                    onConfirm={handleDirectBookingConfirm}
                    onCancel={() => setDirectBookingSlot(null)}
                  />
                )}

                {/* Worker Cards */}
                {filteredWorkers.map((w) => (
                  <BrowseWorkerCard
                    key={w.worker_id}
                    worker={w}
                    lang={lang}
                    hubs={hubs}
                    onSlotClick={handlePrefillFromBrowse}
                  />
                ))}
              </div>
            )}

            {mode === "customer" &&
              typeof customerThread === "string" &&
              customerThread !== "ai" &&
              customerThread !== "browse" && (
                <div className="text-center py-8 text-wa-muted dark:text-wa-muted">
                  <Calendar size={48} className="mx-auto mb-2" />
                  <p className="text-sm">{t.confirmed_bookings}</p>
                </div>
              )}

            {mode === "worker" && workerView === "direct" && (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setWorkerView("ai")}
                  className="px-3 py-1.5 rounded-full bg-wa-surface dark:bg-wa-surface border border-wa-border dark:border-wa-border text-xs font-semibold text-wa-ink dark:text-wa-ink hover:bg-wa-accent hover:text-white transition-colors"
                >
                  {t.worker_sahayak}
                </button>
                <WorkerChatFlow
                  lang={lang}
                  workers={workers}
                  onWorkerRegister={handleWorkerRegister}
                  onWorkerUnavailable={handleWorkerUnavailable}
                />
              </div>
            )}
          </div>
        </div>

        {/* Input Bar (Customer AI + Worker Sahayak) */}
        {((mode === "customer" && customerThread === "ai") ||
          (mode === "worker" && workerView === "ai")) && (
          <div className="min-w-0 border-t border-white/10 bg-slate-950/95 p-3 pl-[6rem] lg:pl-3">
            {showMicNudge && !micPermissionDenied && (
              <p
                role="status"
                className="max-w-4xl mx-auto mb-2 rounded-xl border border-amber-300/60 bg-amber-400/15 px-3 py-2 text-center text-sm font-semibold text-amber-100"
              >
                {t.mic_permission_nudge}
              </p>
            )}
            {micPermissionDenied && (
              <div
                role="alert"
                className="max-w-4xl mx-auto mb-2 rounded-2xl border border-amber-300/70 bg-slate-900 p-3 text-slate-50 shadow-lg"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-amber-200">
                      {t.mic_denied_title}
                    </p>
                    <p className="text-sm">1. {t.mic_denied_step_1}</p>
                    <p className="text-sm">2. {t.mic_denied_step_2}</p>
                  </div>
                  <button
                    type="button"
                    onClick={speakMicPermissionHelp}
                    disabled={!ttsSupported}
                    aria-label={t.speaker_label}
                    title={ttsSupported ? t.speaker_label : t.tts_unsupported}
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                      speakingId === "mic_permission_help"
                        ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-300"
                        : "border-white/15 bg-white/10 text-slate-100 hover:bg-white/20"
                    }`}
                  >
                    <Volume2 size={17} />
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={retryMicPermission}
                    className="inline-flex items-center rounded-full bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
                  >
                    {t.mic_denied_retry}
                  </button>
                </div>
              </div>
            )}
            {(listening || voiceHint || micErrorCode || micSupported === false) && (
              <p
                role="status"
                className={`max-w-4xl mx-auto mb-1 px-3 text-right text-xs ${
                  voiceHint || micErrorCode || micSupported === false
                    ? "text-conflict-fg"
                    : "text-emerald-300"
                }`}
              >
                {listening ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    {t.mic_listening}
                  </span>
                ) : (
                  <>
                    {voiceHint ||
                      (micSupported === false ? t.mic_chrome_hint : null)}
                    {micErrorCode && (
                      <span className="mt-0.5 block text-[10px] font-medium opacity-70">
                        {micErrorCode}
                      </span>
                    )}
                  </>
                )}
              </p>
            )}
            <form
              onSubmit={handleChatSubmit}
              className="mx-auto flex w-full min-w-0 max-w-4xl items-center gap-1.5 rounded-full border border-white/10 bg-slate-900/90 px-2 py-1.5 text-slate-100 shadow-sm"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={mode === "worker" ? t.worker_placeholder : t.placeholder}
                className="min-w-0 flex-1 bg-transparent px-3 py-3 text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  void handleMicTap();
                }}
                disabled={micSupported !== true}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors ${
                  listening
                    ? "bg-emerald-500/20 text-emerald-300 animate-pulse"
                    : micSupported === true
                    ? "text-slate-300 hover:bg-white/10 hover:text-white"
                    : "cursor-not-allowed text-slate-500"
                }`}
                title={micSupported === false ? t.mic_chrome_hint : t.mic_label}
                aria-label={listening ? t.mic_stop_label : t.mic_label}
              >
                <Mic size={20} />
              </button>
              <button
                type="submit"
                disabled={!chatInput.trim() || chatLoading}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors ${
                  chatInput.trim() && !chatLoading
                    ? "bg-emerald-600 text-white hover:bg-emerald-500"
                    : "cursor-not-allowed bg-white/10 text-slate-500"
                }`}
                aria-label={t.send_label}
              >
                <Send size={20} />
              </button>
            </form>
          </div>
        )}
      </main>

      {/* Mobile Sidebar Overlay */}
      {showMobileSidebar && (
        <div
          className="lg:hidden fixed inset-0 bg-black/50 z-50"
          onClick={() => setShowMobileSidebar(false)}
        >
          <aside
            className="w-80 h-full bg-wa-panel dark:bg-wa-panel border-r border-wa-border dark:border-wa-border flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Same sidebar content as desktop */}
            <div className="p-4 border-b border-wa-border dark:border-wa-border space-y-3">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode("customer");
                    setShowMobileSidebar(false);
                  }}
                  className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${
                    mode === "customer"
                      ? "bg-wa-accent text-white"
                      : "bg-wa-surface dark:bg-wa-surface text-wa-ink dark:text-wa-ink hover:bg-wa-surface/80"
                  }`}
                >
                  Customer
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("worker");
                    setShowMobileSidebar(false);
                  }}
                  className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${
                    mode === "worker"
                      ? "bg-wa-accent text-white"
                      : "bg-wa-surface dark:bg-wa-surface text-wa-ink dark:text-wa-ink hover:bg-wa-surface/80"
                  }`}
                >
                  Worker
                </button>
              </div>
              <div className="flex gap-2 flex-wrap">
                {(Object.keys(LANG_LABELS) as SupportedLang[]).map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLang(l)}
                    className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                      lang === l
                        ? "bg-primary text-white"
                        : "bg-wa-surface dark:bg-wa-surface text-wa-muted dark:text-wa-muted hover:bg-admin-hover dark:hover:bg-admin-hover"
                    }`}
                  >
                    {LANG_LABELS[l]}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex-1 overflow-y-auto">
              {mode === "customer" && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerThread("ai");
                      setShowMobileSidebar(false);
                    }}
                    className={`w-full p-3 text-left hover:bg-wa-surface dark:hover:bg-wa-surface transition-colors border-b border-wa-border dark:border-wa-border ${
                      customerThread === "ai" ? "bg-wa-surface dark:bg-wa-surface" : ""
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-wa-accent flex items-center justify-center">
                        <MessageCircle size={20} className="text-white" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-sm text-wa-ink dark:text-wa-ink">
                          {t.chowksetu_ai}
                        </div>
                        <div className="text-xs text-wa-muted dark:text-wa-muted truncate">
                          {t.greeting_customer.slice(0, 40)}...
                        </div>
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerThread("browse");
                      setShowMobileSidebar(false);
                    }}
                    className={`w-full p-3 text-left hover:bg-wa-surface dark:hover:bg-wa-surface transition-colors border-b border-wa-border dark:border-wa-border ${
                      customerThread === "browse" ? "bg-wa-surface dark:bg-wa-surface" : ""
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-accent flex items-center justify-center">
                        <User size={20} className="text-white" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-sm text-wa-ink dark:text-wa-ink">
                          {t.mistri_dekho}
                        </div>
                        <div className="text-xs text-wa-muted dark:text-wa-muted">Direct booking</div>
                      </div>
                    </div>
                  </button>
                </>
              )}
              {mode === "worker" && (
                <button
                  type="button"
                  className="w-full p-3 text-left bg-wa-surface dark:bg-wa-surface border-b border-wa-border dark:border-wa-border"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-primary flex items-center justify-center">
                      <User size={20} className="text-white" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-sm text-wa-ink dark:text-wa-ink">
                        {t.worker_sahayak}
                      </div>
                      <div className="text-xs text-wa-muted dark:text-wa-muted">
                        {t.greeting_worker}
                      </div>
                    </div>
                  </div>
                </button>
              )}
            </div>
            <div className="p-3 border-t border-wa-border dark:border-wa-border space-y-2">
              <a
                href="/admin"
                className="block text-center py-2 rounded-lg bg-admin-card dark:bg-admin-card text-admin-text dark:text-admin-text text-sm font-semibold hover:bg-admin-hover dark:hover:bg-admin-hover transition-colors border border-admin-border dark:border-admin-border"
              >
                {t.admin_link}
              </a>
              {hasRaceDemo && (
                <button
                  type="button"
                  onClick={handleDemoSlotClick}
                  className="w-full py-2 rounded-lg bg-stale-bg text-stale-fg text-sm font-semibold hover:bg-stale-fg hover:text-white transition-colors"
                >
                  {t.demo_slot_label}
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

      {showOtpModal && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeOtpModal();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="otp-login-title"
            className="w-full max-w-sm rounded-2xl border border-wa-border bg-wa-panel p-5 shadow-xl dark:bg-wa-panel"
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2
                id="otp-login-title"
                className="text-lg font-semibold text-wa-ink dark:text-wa-ink"
              >
                Login with mobile
              </h2>
              <button
                type="button"
                onClick={closeOtpModal}
                className="rounded-lg px-2 py-1 text-sm text-wa-muted hover:bg-wa-surface dark:hover:bg-wa-surface"
                aria-label="Close login dialog"
              >
                Close
              </button>
            </div>

            {otpStep === "mobile" ? (
              <form onSubmit={handleRequestOtp} className="space-y-4">
                <div>
                  <label
                    htmlFor="login-mobile"
                    className="mb-1 block text-sm font-medium text-wa-ink dark:text-wa-ink"
                  >
                    Mobile number
                  </label>
                  <input
                    id="login-mobile"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    maxLength={10}
                    value={loginMobile}
                    onChange={(event) =>
                      setLoginMobile(event.currentTarget.value.replace(/\D/g, "").slice(0, 10))
                    }
                    placeholder="10-digit mobile number"
                    className="w-full rounded-lg border border-wa-border bg-wa-surface px-3 py-2 text-sm text-wa-ink outline-none focus:ring-2 focus:ring-wa-accent dark:bg-wa-surface dark:text-wa-ink"
                    autoFocus
                  />
                </div>
                {authError && (
                  <p role="alert" className="text-sm text-conflict-fg">
                    {authError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-full rounded-lg bg-wa-accent px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                >
                  {authLoading ? "Sending..." : "Send OTP"}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <p className="text-sm text-wa-muted dark:text-wa-muted">
                  Enter the 6-digit OTP sent to {maskMobileNumber(loginMobile)}.
                </p>
                <div>
                  <label
                    htmlFor="login-otp"
                    className="mb-1 block text-sm font-medium text-wa-ink dark:text-wa-ink"
                  >
                    One-time password
                  </label>
                  <input
                    id="login-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={loginOtp}
                    onChange={(event) =>
                      setLoginOtp(event.currentTarget.value.replace(/\D/g, "").slice(0, 6))
                    }
                    placeholder="6-digit OTP"
                    className="w-full rounded-lg border border-wa-border bg-wa-surface px-3 py-2 text-sm text-wa-ink outline-none focus:ring-2 focus:ring-wa-accent dark:bg-wa-surface dark:text-wa-ink"
                    autoFocus
                  />
                </div>
                {devOtp && (
                  <p className="text-xs text-wa-muted dark:text-wa-muted">
                    Dev OTP: <code className="font-semibold">{devOtp}</code>
                  </p>
                )}
                {authError && (
                  <p role="alert" className="text-sm text-conflict-fg">
                    {authError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-full rounded-lg bg-wa-accent px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                >
                  {authLoading ? "Verifying..." : "Verify & Login"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOtpStep("mobile");
                    setLoginOtp("");
                    setDevOtp(null);
                    setAuthError(null);
                  }}
                  className="w-full text-center text-sm font-medium text-wa-accent underline underline-offset-2"
                >
                  Change number
                </button>
              </form>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
