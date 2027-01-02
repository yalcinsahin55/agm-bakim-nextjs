"use client";

import { useEffect, useRef, useState } from "react";

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

export default function AssistantVoiceInput({ disabled, onTranscript }: { disabled: boolean; onTranscript: (text: string) => void }) {
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    const speechWindow = window as typeof window & { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor };
    setSupported(Boolean(speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition));
    return () => {
      try { recognitionRef.current?.stop(); } catch { /* already stopped */ }
      recognitionRef.current = null;
    };
  }, []);

  if (!supported) return <span role="status" aria-live="polite" className="max-w-[150px] text-[9px] leading-3 text-faint">Bu tarayıcı sesli girişi desteklemiyor. Soruyu yazabilir veya telefon klavyesinin mikrofonunu kullanabilirsin.</span>;

  function toggleListening() {
    const speechWindow = window as typeof window & { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor };
    if (listening) {
      try { recognitionRef.current?.stop(); } catch { /* already stopped */ }
      return;
    }
    try { recognitionRef.current?.stop(); } catch { /* already stopped */ }
    recognitionRef.current = null;
    const Constructor = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Constructor) return;
    const recognition = new Constructor();
    recognition.lang = "tr-TR";
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => { setListening(true); setStatus("Dinleniyor... Konuşabilirsin."); };
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        onTranscript(transcript);
        setStatus("Soru hazırlandı; göndermeden önce kontrol edebilirsin.");
      } else {
        setStatus("Ses algılanamadı; tekrar deneyebilir veya yazabilirsin.");
      }
    };
    recognition.onerror = (event) => {
      setListening(false);
      recognitionRef.current = null;
      const errorMessage = event.error === "not-allowed" || event.error === "service-not-allowed"
        ? "Mikrofon izni verilmedi. Tarayıcı ayarlarından izin ver veya soruyu yaz."
        : event.error === "no-speech"
          ? "Ses algılanamadı; tekrar deneyebilir veya yazabilirsin."
          : "Sesli giriş başlatılamadı; soruyu yazabilirsin.";
      setStatus(errorMessage);
    };
    recognition.onend = () => { setListening(false); recognitionRef.current = null; };
    recognitionRef.current = recognition;
    setStatus("Mikrofon başlatılıyor...");
    try {
      recognition.start();
    } catch {
      setListening(false);
      recognitionRef.current = null;
      setStatus("Sesli giriş başlatılamadı. Mikrofon iznini ve tarayıcı ayarlarını kontrol et.");
    }
  }

  return <div className="flex min-w-[74px] flex-col items-start gap-1"><button type="button" onClick={toggleListening} disabled={disabled} aria-label={listening ? "Sesli girişi durdur" : "Sesli soru söyle"} aria-pressed={listening} className={`rounded-control border px-3 py-2.5 text-[10px] font-bold transition ${listening ? "border-red/50 bg-red/10 text-red" : "border-border bg-panel text-muted hover:border-amber/50 hover:text-amber"} disabled:cursor-not-allowed disabled:opacity-50`}>{listening ? "Durdur" : "Mikrofon"}</button>{status && <span role="status" aria-live="polite" className="max-w-[150px] text-[9px] leading-3 text-faint">{status}</span>}</div>;
}
