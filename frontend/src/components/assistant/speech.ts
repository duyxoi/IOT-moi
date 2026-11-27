"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Web Speech API chưa có trong lib.dom của TypeScript; khai báo phần đang dùng.
type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
type RecognitionEvent = {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
};
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionConstructor = new () => Recognition;

const TTS_KEY = "plantcare_assistant_tts";
const ERRORS: Record<string, string> = {
  "not-allowed":
    "Chưa được cấp quyền micro. Hãy cho phép micro trên thanh địa chỉ.",
  "service-not-allowed": "Trình duyệt chặn nhận giọng nói trên trang này.",
  "no-speech": "Không nghe thấy gì. Hãy bấm micro và nói lại.",
  "audio-capture": "Không tìm thấy micro.",
  network: "Nhận giọng nói cần kết nối internet.",
};

function recognitionClass(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export function speechSupportNote() {
  if (typeof window === "undefined") return "";
  if (!window.isSecureContext)
    return "Micro chỉ dùng được qua https hoặc http://localhost.";
  if (!recognitionClass())
    return "Trình duyệt này chưa hỗ trợ nhận giọng nói; hãy dùng Chrome hoặc Edge.";
  return "";
}

/** Nhận một câu nói tiếng Việt; gọi onFinal với câu hoàn chỉnh. */
export function useVoiceInput(onFinal: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState("");
  // Trợ lý chỉ render ở client sau khi đăng nhập nên đọc khả năng trình duyệt ngay được.
  const [supported] = useState(() => !speechSupportNote());
  const recognition = useRef<Recognition | null>(null);
  const finalText = useRef("");
  const callback = useRef(onFinal);
  useEffect(() => {
    callback.current = onFinal;
  }, [onFinal]);
  useEffect(() => () => recognition.current?.abort(), []);

  const start = useCallback(() => {
    const Recognition = recognitionClass();
    if (!Recognition) return;
    window.speechSynthesis?.cancel();
    recognition.current?.abort();
    const item = new Recognition();
    item.lang = "vi-VN";
    item.continuous = false;
    item.interimResults = true;
    item.maxAlternatives = 1;
    finalText.current = "";
    item.onresult = (event) => {
      let partial = "";
      for (
        let index = event.resultIndex;
        index < event.results.length;
        index++
      ) {
        const result = event.results[index];
        if (result.isFinal) finalText.current += result[0].transcript;
        else partial += result[0].transcript;
      }
      setInterim((finalText.current + partial).trim());
    };
    item.onerror = (event) => {
      if (event.error !== "aborted")
        setError(ERRORS[event.error] ?? `Lỗi nhận giọng nói: ${event.error}`);
    };
    item.onend = () => {
      setListening(false);
      setInterim("");
      recognition.current = null;
      const text = finalText.current.trim();
      if (text) callback.current(text);
    };
    recognition.current = item;
    setError("");
    setInterim("");
    setListening(true);
    item.start();
  }, []);

  const stop = useCallback(() => recognition.current?.stop(), []);
  return { supported, listening, interim, error, start, stop };
}

function vietnameseVoice() {
  const voices = window.speechSynthesis.getVoices();
  return (
    voices.find(
      (voice) => /^vi/i.test(voice.lang) && /natural|online/i.test(voice.name),
    ) ??
    voices.find((voice) => /^vi/i.test(voice.lang)) ??
    null
  );
}

/** Đọc câu trả lời bằng giọng tiếng Việt có sẵn trên máy, nếu người dùng bật. */
export function useSpeaker() {
  const [enabled, setEnabled] = useState(
    () =>
      typeof window !== "undefined" &&
      window.localStorage.getItem(TTS_KEY) === "on",
  );
  const [hasVoice, setHasVoice] = useState(
    () => typeof window !== "undefined" && !!window.speechSynthesis,
  );
  useEffect(() => {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    // Chrome nạp danh sách giọng bất đồng bộ; kiểm tra lại khi danh sách thay đổi.
    const check = () => setHasVoice(!!vietnameseVoice());
    const timer = setTimeout(check, 300);
    window.speechSynthesis.addEventListener("voiceschanged", check);
    return () => {
      clearTimeout(timer);
      window.speechSynthesis.removeEventListener("voiceschanged", check);
    };
  }, []);

  const toggle = useCallback(() => {
    setEnabled((current) => {
      window.localStorage.setItem(TTS_KEY, current ? "off" : "on");
      if (current) window.speechSynthesis?.cancel();
      return !current;
    });
  }, []);

  const speak = useCallback(
    (text: string) => {
      if (!enabled || typeof window === "undefined" || !window.speechSynthesis)
        return;
      const voice = vietnameseVoice();
      if (!voice) return;
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text.slice(0, 600));
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = 1.05;
      window.speechSynthesis.speak(utterance);
    },
    [enabled],
  );
  return { enabled, hasVoice, toggle, speak };
}
