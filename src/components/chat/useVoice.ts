"use client";

import { useEffect, useRef, useState } from "react";

export function useVoiceOutput() {
  const [ttsSupported, setTtsSupported] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setTtsSupported("speechSynthesis" in window);
  }, []);

  const speak = (id: string, text: string) => {
    if (typeof window === "undefined" || !window.speechSynthesis) return;

    // Cancel previous
    window.speechSynthesis.cancel();

    // Strip markdown symbols
    const cleanText = text
      .replace(/[#*_`~\[\]()]/g, "")
      .replace(/^[-•]\s+/gm, "")
      .trim();

    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = "hi-IN";
    utterance.rate = 0.9;

    utterance.onend = () => {
      setSpeakingId(null);
    };

    utterance.onerror = () => {
      setSpeakingId(null);
    };

    utteranceRef.current = utterance;
    window.speechSynthesis.speak(utterance);
    setSpeakingId(id);
  };

  const stopSpeaking = () => {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    setSpeakingId(null);
  };

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  return { ttsSupported, speakingId, speak, stopSpeaking };
}
