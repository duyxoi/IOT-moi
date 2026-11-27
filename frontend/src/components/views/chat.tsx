"use client";

import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { type Command, request } from "@/lib/api";
import {
  type ActionState,
  type Proposal,
  CANCEL_WORDS,
  CONFIRM_WORDS,
  describeCommand,
  executeProposal,
  expired,
} from "../assistant/actions";
import {
  speechSupportNote,
  useSpeaker,
  useVoiceInput,
} from "../assistant/speech";
import { usePlantcare } from "../plantcare-context";
import styles from "./chat.module.css";

type Mode = "cloud" | "local" | "auto";
type Conversation = { id: string; title: string; default_mode: Mode };
type ConversationPage = { items: Conversation[]; next_offset: number | null };
type Source = {
  kind: string;
  ref: string | null;
  timestamp: string | null;
  data_source: string | null;
  stale: boolean;
  model_version: string | null;
  citation?: {
    title: string;
    publisher: string;
    section: string;
    version: string;
    revision: string;
    url: string | null;
  };
};
type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  details: {
    agents_used?: string[];
    sources?: Source[];
    llm?: {
      actual_provider: "cloud" | "local";
      model: string;
      fallback_used: boolean;
    };
    proposed_action?: Proposal | null;
  };
};
type MessagePage = {
  items: Message[];
  conversation: Conversation;
  next_before_turn: number | null;
};
type Turn = {
  conversation: Conversation;
  user_message: Message;
  assistant_message: Message;
};
type ProviderInfo = {
  default_mode: Mode;
  auto_preference: "cloud" | "local";
  providers: { name: "cloud" | "local"; model: string; configured: boolean }[];
  actions_enabled?: boolean;
};

const labels: Record<string, string> = {
  cloud: "Cloud",
  local: "Local",
  auto: "Tự động",
  iot: "Thiết bị",
  irrigation: "Tưới",
  weather: "Thời tiết",
  plant_health: "Phân tích ảnh",
  supervisor: "Trợ lý",
  device: "Trạng thái thiết bị",
  sensor: "Số đo",
  command: "Phản hồi lệnh",
  image: "Kết quả ảnh",
  alert: "Cảnh báo",
  knowledge: "Tra cứu tài liệu",
  simulation: "nguồn simulation",
  demo_scenario: "kịch bản DEMO",
  openweather_current: "quan trắc OpenWeather",
};
const questions = [
  "Độ ẩm đất hiện tại bao nhiêu?",
  "Vì sao hệ thống chưa tưới?",
  "Dự báo mưa còn hiệu lực không?",
  "Ảnh gần nhất có bao nhiêu quả chín?",
  "Ảnh lá mới nhất gợi ý gì và nên kiểm tra dấu hiệu nào?",
];
const actionQuestions = [
  "Tưới thử 3 giây",
  "Bật tưới tự động mỗi 1 phút, ngưỡng 30%, tưới 4 giây, nghỉ 30 giây",
  "Giả lập trời sắp mưa",
  "Chụp ảnh cây và phân tích",
];
const dateTime = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  dateStyle: "short",
  timeStyle: "short",
});

function errorText(error: unknown) {
  if (error instanceof Error) {
    if (error.name === "TimeoutError")
      return "Phản hồi quá thời gian. Hãy thử gửi lại.";
    return error.message;
  }
  return "Chưa kết nối được trợ lý.";
}

function AnswerDetails({ details }: { details: Message["details"] }) {
  const { llm, sources, agents_used: agents } = details;
  const citedSources = sources?.filter(
    (source) => source.kind === "knowledge" && source.citation,
  );
  return (
    <>
      {llm && (
        <p className={styles.metadata}>
          {labels[llm.actual_provider]} · {llm.model}
          {llm.fallback_used && " · Đã chuyển nhà cung cấp"}
          {!!agents?.length &&
            ` · ${agents.map((agent) => labels[agent] ?? agent).join(", ")}`}
        </p>
      )}
      {!!sources?.length && (
        <details className={styles.sources}>
          <summary>Nguồn dữ liệu</summary>
          <ul>
            {sources.map((source) => {
              const key = `${source.kind}-${source.ref ?? ""}`;
              const citation = source.citation;
              if (source.kind === "knowledge" && citation) {
                return (
                  <li key={key}>
                    [{(citedSources?.indexOf(source) ?? -1) + 1}]{" "}
                    {citation.url?.startsWith("https://") ? (
                      <a href={citation.url} target="_blank" rel="noreferrer">
                        {citation.title}
                      </a>
                    ) : (
                      citation.title
                    )}
                    {` · ${citation.publisher} · ${citation.section} · ${citation.revision} (${citation.version})`}
                  </li>
                );
              }
              return (
                <li key={key}>
                  {labels[source.kind] ?? source.kind}
                  {source.timestamp &&
                    ` · ${dateTime.format(new Date(source.timestamp))}`}
                  {source.data_source &&
                    ` · ${labels[source.data_source] ?? source.data_source}`}
                  {source.model_version && ` · ${source.model_version}`}
                  {source.stale && " · Dữ liệu cũ"}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </>
  );
}

function ActionCard({
  proposal,
  state,
  command,
  busy,
  run,
  cancel,
}: {
  proposal: Proposal;
  state: ActionState | undefined;
  command: Command | undefined;
  busy: boolean;
  run: () => void;
  cancel: () => void;
}) {
  const waiting = !state || state.status === "pending";
  const stale = waiting && expired(proposal);
  return (
    <div className={styles.action} role="group" aria-label="Thao tác đề xuất">
      <strong>{proposal.summary}</strong>
      {waiting && !stale && (
        <div className={styles.actionButtons}>
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={run}
          >
            {proposal.confirm ? "Xác nhận" : "Thực hiện"}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={cancel}
          >
            Hủy
          </button>
        </div>
      )}
      {stale && <p>Đề xuất đã hết hạn. Hãy nói lại yêu cầu nếu vẫn cần.</p>}
      {state?.status === "running" && <p role="status">Đang thực hiện…</p>}
      {state?.status === "cancelled" && <p>Đã hủy, không gửi lệnh.</p>}
      {state?.status === "failed" && (
        <p className={styles.actionFailed}>
          Không thực hiện được: {state.text}
        </p>
      )}
      {state?.status === "done" && (
        <p className={styles.actionDone}>
          ✓ {state.text}
          {command && ` Thiết bị: ${describeCommand(command)}.`}
        </p>
      )}
    </div>
  );
}

export function ChatView({ compact = false }: { compact?: boolean }) {
  const { token, data } = usePlantcare();
  const [providerInfo, setProviderInfo] = useState<ProviderInfo | null>(null);
  const [providerHealth, setProviderHealth] = useState<
    Partial<Record<"cloud" | "local", boolean>>
  >({});
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [beforeTurn, setBeforeTurn] = useState<number | null>(null);
  const [mode, setMode] = useState<Mode>("cloud");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [actions, setActions] = useState<Record<string, ActionState>>({});
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const started = useRef(new Set<string>());
  const policy = useRef(data.policy);
  const inputId = useId();
  const speaker = useSpeaker();
  const [voiceNote] = useState(speechSupportNote);
  useEffect(() => {
    policy.current = data.policy;
  }, [data.policy]);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    void Promise.all([
      request<ProviderInfo>("/chat/providers", token, options),
      request<ConversationPage>("/chat/conversations", token, options),
    ])
      .then(([providers, page]) => {
        if (controller.signal.aborted) return;
        setProviderInfo(providers);
        setMode(providers.default_mode);
        setConversations(page.items);
        setNextOffset(page.next_offset);
        setReady(true);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(errorText(failure));
      });
    void request<{ providers: typeof providerHealth }>(
      "/chat/health",
      token,
      options,
    )
      .then((data) => {
        if (!controller.signal.aborted) setProviderHealth(data.providers);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [token]);

  function newConversation() {
    setConversation(null);
    setMessages([]);
    setBeforeTurn(null);
    setMode(providerInfo?.default_mode ?? "cloud");
    setDraft("");
    setError("");
    input.current?.focus();
  }

  async function selectConversation(item: Conversation) {
    setBusy(true);
    setError("");
    try {
      const page = await request<MessagePage>(
        `/chat/conversations/${item.id}/messages`,
        token,
      );
      setConversation(page.conversation);
      setMessages(page.items);
      setBeforeTurn(page.next_before_turn);
      setMode(page.conversation.default_mode);
      setDraft("");
      requestAnimationFrame(() =>
        log.current?.scrollTo({ top: log.current.scrollHeight }),
      );
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  async function loadMore() {
    if (nextOffset === null) return;
    setBusy(true);
    setError("");
    try {
      const page = await request<ConversationPage>(
        `/chat/conversations?offset=${nextOffset}`,
        token,
      );
      setConversations((current) => [
        ...new Map(
          [...current, ...page.items].map((item) => [item.id, item]),
        ).values(),
      ]);
      setNextOffset(page.next_offset);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  async function loadOlderMessages() {
    if (!conversation || beforeTurn === null) return;
    setBusy(true);
    setError("");
    try {
      const page = await request<MessagePage>(
        `/chat/conversations/${conversation.id}/messages?before_turn=${beforeTurn}`,
        token,
      );
      setMessages((current) => [...page.items, ...current]);
      setBeforeTurn(page.next_before_turn);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  // Chỉ câu trả lời cuối cùng mới nhận "xác nhận" bằng lời; đã hỏi sang chuyện khác thì
  // phải bấm nút trên thẻ, tránh nghe nhầm làm chạy một lệnh bơm cũ.
  function pendingConfirmation() {
    const message = messages.at(-1);
    const proposal = message?.details.proposed_action;
    if (message?.role !== "assistant" || !proposal?.confirm) return null;
    if (
      expired(proposal) ||
      actions[message.id] ||
      started.current.has(message.id)
    )
      return null;
    return { id: message.id, proposal };
  }

  async function runAction(id: string, proposal: Proposal) {
    // Ref chặn bấm đúp trước khi state kịp cập nhật.
    if (started.current.has(id)) return;
    started.current.add(id);
    setActions((current) => ({ ...current, [id]: { status: "running" } }));
    try {
      const result = await executeProposal(proposal, token, policy.current);
      setActions((current) => ({
        ...current,
        [id]: { status: "done", ...result },
      }));
      speaker.speak(result.text);
    } catch (failure) {
      const text = errorText(failure);
      setActions((current) => ({
        ...current,
        [id]: { status: "failed", text },
      }));
      speaker.speak(`Không thực hiện được. ${text}`);
    }
  }

  function cancelAction(id: string) {
    if (started.current.has(id)) return;
    started.current.add(id);
    setActions((current) => ({ ...current, [id]: { status: "cancelled" } }));
    speaker.speak("Đã hủy.");
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit(draft);
  }

  async function submit(text: string) {
    const message = text.trim();
    if (!message || busy) return;
    const pending = pendingConfirmation();
    if (pending && CONFIRM_WORDS.test(message)) {
      setDraft("");
      await runAction(pending.id, pending.proposal);
      return;
    }
    if (pending && CANCEL_WORDS.test(message)) {
      setDraft("");
      cancelAction(pending.id);
      return;
    }
    setBusy(true);
    setSending(true);
    setError("");
    try {
      let selected = conversation;
      if (!selected) {
        selected = await request<Conversation>("/chat/conversations", token, {
          method: "POST",
          body: JSON.stringify({ default_mode: mode }),
        });
        setConversation(selected);
        setConversations((items) => [selected!, ...items]);
      }
      const key = JSON.stringify([selected.id, mode, message]);
      if (attempt.current?.key !== key)
        attempt.current = { key, id: crypto.randomUUID() };
      const turn = await request<Turn>(
        `/chat/conversations/${selected.id}/messages`,
        token,
        {
          method: "POST",
          signal: AbortSignal.timeout(55000),
          body: JSON.stringify({
            message,
            mode,
            request_id: attempt.current.id,
          }),
        },
      );
      setMessages((current) => [
        ...new Map(
          [...current, turn.user_message, turn.assistant_message].map(
            (item) => [item.id, item],
          ),
        ).values(),
      ]);
      setConversation(turn.conversation);
      setConversations((items) => [
        turn.conversation,
        ...items.filter((item) => item.id !== turn.conversation.id),
      ]);
      attempt.current = null;
      setDraft("");
      requestAnimationFrame(() =>
        log.current?.scrollTo({ top: log.current.scrollHeight }),
      );
      const proposal = turn.assistant_message.details.proposed_action;
      if (proposal && !proposal.confirm) {
        void runAction(turn.assistant_message.id, proposal);
      } else {
        speaker.speak(turn.assistant_message.content);
      }
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
      setSending(false);
    }
  }

  const voice = useVoiceInput((text) => void submit(text));
  const unavailable = mode !== "auto" && providerHealth[mode] === false;
  return (
    <div className={compact ? styles.compact : styles.layout}>
      {!compact && (
        <aside className={`card ${styles.history}`} aria-label="Hội thoại">
          <div className={styles.historyHeading}>
            <h2>Hội thoại</h2>
            <button
              type="button"
              className="button secondary"
              onClick={newConversation}
              disabled={busy || !ready}
            >
              Hội thoại mới
            </button>
          </div>
          <ul>
            {conversations.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => selectConversation(item)}
                  aria-current={
                    item.id === conversation?.id ? "true" : undefined
                  }
                >
                  {item.title}
                </button>
              </li>
            ))}
          </ul>
          {nextOffset !== null && (
            <button
              className="text-button"
              type="button"
              disabled={busy}
              onClick={loadMore}
            >
              Xem thêm hội thoại
            </button>
          )}
        </aside>
      )}
      <section
        className={`${compact ? "" : "card"} ${styles.panel}`}
        aria-label="Trò chuyện với trợ lý"
      >
        <div className={styles.toolbar}>
          <h2>{conversation?.title ?? "Hỏi về vườn cà chua"}</h2>
          {compact && (
            <button
              type="button"
              className="button secondary"
              onClick={newConversation}
              disabled={busy || !ready || !conversation}
            >
              Hội thoại mới
            </button>
          )}
          <label>
            Mô hình
            <select
              value={mode}
              disabled={busy || !ready}
              onChange={(event) => setMode(event.target.value as Mode)}
            >
              <option value="cloud">Cloud</option>
              <option value="local">Local</option>
              <option value="auto">Tự động</option>
            </select>
          </label>
        </div>
        {unavailable && (
          <p className={styles.notice} role="status">
            {mode === "cloud"
              ? "Cloud chưa sẵn sàng. Kiểm tra API key và quyền truy cập model."
              : "Local chưa sẵn sàng. Kiểm tra Ollama và model đã tải."}
          </p>
        )}
        {mode === "auto" && (
          <p className={styles.metadata}>
            Ưu tiên {labels[providerInfo?.auto_preference ?? "cloud"]}. Khi dùng
            Cloud, câu hỏi được gửi đến nhà cung cấp.
          </p>
        )}
        {!ready && !error && <p role="status">Đang mở trợ lý…</p>}
        {ready && !messages.length && (
          <div className={styles.suggestions} aria-label="Câu hỏi gợi ý">
            {[
              ...(providerInfo?.actions_enabled ? actionQuestions : []),
              ...(compact ? questions.slice(0, 2) : questions),
            ].map((question) => (
              <button
                key={question}
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => {
                  setDraft(question);
                  input.current?.focus();
                }}
              >
                {question}
              </button>
            ))}
          </div>
        )}
        {beforeTurn !== null && (
          <button
            className="text-button"
            type="button"
            disabled={busy}
            onClick={loadOlderMessages}
          >
            Xem tin nhắn trước
          </button>
        )}
        {!!messages.length && (
          <ol ref={log} className={styles.messages} aria-live="polite">
            {messages.map((message) => (
              <li
                key={message.id}
                className={
                  message.role === "user" ? styles.user : styles.assistant
                }
              >
                <strong>{message.role === "user" ? "Bạn" : "Trợ lý"}</strong>
                <p>{message.content}</p>
                {message.role === "assistant" &&
                  message.details.proposed_action && (
                    <ActionCard
                      proposal={message.details.proposed_action}
                      state={actions[message.id]}
                      command={data.commands?.find((command) => {
                        const state = actions[message.id];
                        return (
                          state?.status === "done" &&
                          command.id === state.commandId
                        );
                      })}
                      busy={busy}
                      run={() =>
                        void runAction(
                          message.id,
                          message.details.proposed_action!,
                        )
                      }
                      cancel={() => cancelAction(message.id)}
                    />
                  )}
                {message.role === "assistant" && (
                  <AnswerDetails details={message.details} />
                )}
              </li>
            ))}
          </ol>
        )}
        {sending && (
          <p role="status" className={styles.metadata}>
            Đang tìm dữ liệu và soạn câu trả lời…
          </p>
        )}
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        {voice.listening && (
          <p role="status" className={styles.listening}>
            Đang nghe… {voice.interim}
          </p>
        )}
        {voice.error && !voice.listening && (
          <p role="alert" className={styles.notice}>
            {voice.error}
          </p>
        )}
        <form className={styles.compose} onSubmit={send}>
          <label htmlFor={inputId}>Câu hỏi của bạn</label>
          <textarea
            ref={input}
            id={inputId}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void submit(draft);
              }
            }}
            rows={compact ? 2 : 3}
            maxLength={1200}
            disabled={busy || !ready}
          />
          <div className={styles.composeActions}>
            <span>
              {providerInfo?.actions_enabled
                ? "Trợ lý đọc dữ liệu và thực hiện thao tác sau khi bạn xác nhận."
                : "Trợ lý có thể tư vấn từ dữ liệu hiện có."}
            </span>
            <div className={styles.composeButtons}>
              <button
                type="button"
                className={`button secondary ${speaker.enabled ? styles.toggled : ""}`}
                aria-pressed={speaker.enabled}
                onClick={speaker.toggle}
                disabled={!speaker.hasVoice}
                title={
                  speaker.hasVoice
                    ? "Đọc câu trả lời bằng giọng nói"
                    : "Máy chưa có giọng đọc tiếng Việt"
                }
              >
                {speaker.enabled ? "🔊 Đang đọc" : "🔈 Đọc trả lời"}
              </button>
              <button
                type="button"
                className={`button secondary ${voice.listening ? styles.toggled : ""}`}
                aria-label={voice.listening ? "Dừng nghe" : "Nói với trợ lý"}
                aria-pressed={voice.listening}
                onClick={voice.listening ? voice.stop : voice.start}
                disabled={!voice.supported || !ready || busy}
                title={voiceNote || "Bấm rồi nói bằng tiếng Việt"}
              >
                {voice.listening ? "⏹ Dừng" : "🎤 Nói"}
              </button>
              <button
                className="button"
                disabled={!ready || busy || !draft.trim()}
                type="submit"
              >
                {sending ? "Đang gửi…" : "Gửi câu hỏi"}
              </button>
            </div>
          </div>
          {voiceNote && <p className={styles.metadata}>{voiceNote}</p>}
        </form>
      </section>
    </div>
  );
}
