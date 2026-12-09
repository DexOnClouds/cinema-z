import { useEffect, useRef, useState } from "react";
import { PaperPlaneRightIcon, XIcon } from "@phosphor-icons/react";
import { ChatMessage } from "../types/sync";

interface Props {
  isOpen: boolean;
  peerConnected: boolean;
  peerName: string | null;
  messages: ChatMessage[];
  whispers: ChatMessage[];
  peerTyping: boolean;
  onSend: (text: string) => Promise<void>;
  onTyping: (isTyping: boolean) => void;
  onClose: () => void;
  onOpen: () => void;
}

const QUICK_REACTIONS = ["🍿", "😂", "😱", "❤️", "🔥"];

export function ChatDrawer({
  isOpen,
  peerConnected,
  peerName,
  messages,
  whispers,
  peerTyping,
  onSend,
  onTyping,
  onClose,
  onOpen,
}: Props) {
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastTypingSentAtRef = useRef(0);
  const stopTypingTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (isOpen && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [isOpen, messages.length, peerTyping]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (stopTypingTimerRef.current) {
        window.clearTimeout(stopTypingTimerRef.current);
      }
    };
  }, []);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!peerConnected) return;
    if (val.trim().length === 0) {
      if (stopTypingTimerRef.current) window.clearTimeout(stopTypingTimerRef.current);
      onTyping(false);
      return;
    }
    const now = performance.now();
    if (now - lastTypingSentAtRef.current > 1200) {
      lastTypingSentAtRef.current = now;
      onTyping(true);
    }
    if (stopTypingTimerRef.current) window.clearTimeout(stopTypingTimerRef.current);
    stopTypingTimerRef.current = window.setTimeout(() => {
      onTyping(false);
    }, 2000);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    if (stopTypingTimerRef.current) window.clearTimeout(stopTypingTimerRef.current);
    lastTypingSentAtRef.current = 0;
    const msg = draft;
    setDraft("");
    await onSend(msg);
  };

  return (
    <>
      {/* Minimal liquid-glass whisper stack + typing bubble on the right when chat is closed */}
      {!isOpen && (whispers.length > 0 || peerTyping) && (
        <div className="chat-whisper-stack">
          {whispers.map((w) => (
            <button
              key={w.id}
              className="chat-whisper-bubble"
              onClick={(e) => {
                e.stopPropagation();
                onOpen();
              }}
              title="Click to open chat"
            >
              <span className="whisper-sender">{w.sender}</span>
              <span className="whisper-text">{w.text}</span>
            </button>
          ))}

          {peerTyping && (
            <button
              className="chat-typing-pill"
              onClick={(e) => {
                e.stopPropagation();
                onOpen();
              }}
              title="Click to open chat"
            >
              <span className="typing-avatar-dot" />
              <span className="typing-label">
                <strong>{peerName ?? "Friend"}</strong> is typing
              </span>
              <span className="typing-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </button>
          )}
        </div>
      )}

      {/* Sleek translucent glass chat drawer */}
      {isOpen && (
        <aside
          className="chat-drawer"
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <div className="chat-drawer-head">
            <div className="chat-head-left">
              <span
                className={`seat-dot ${peerConnected ? "online" : "warn"}`}
              />
              <span>{peerName ? `Chat • ${peerName}` : "Theater Chat"}</span>
            </div>
            <button
              className="icon-btn chat-close-btn"
              onClick={onClose}
              title="Close Chat (Esc)"
            >
              <XIcon size={16} weight="bold" />
            </button>
          </div>

          <div className="chat-messages" ref={listRef}>
            {messages.length === 0 && !peerTyping ? (
              <div className="chat-empty">
                {peerConnected
                  ? "Messages are live P2P only — never saved anywhere."
                  : "Invite a friend to start chatting."}
              </div>
            ) : (
              <>
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`chat-msg ${m.isSelf ? "self" : "peer"}`}
                  >
                    {!m.isSelf && <span className="chat-author">{m.sender}</span>}
                    <div className="chat-bubble">{m.text}</div>
                  </div>
                ))}
                {peerTyping && (
                  <div className="chat-typing-inline">
                    <span className="typing-label">
                      <strong>{peerName ?? "Friend"}</strong> is typing
                    </span>
                    <span className="typing-dots" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                  </div>
                )}
              </>
            )}
          </div>

          {peerConnected && (
            <div className="chat-reactions">
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="reaction-btn"
                  onClick={() => onSend(emoji)}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}

          <form className="chat-input-row" onSubmit={handleSubmit}>
            <input
              ref={inputRef}
              className="chat-input"
              placeholder={
                peerConnected ? "Message (Esc to hide)..." : "Not connected"
              }
              disabled={!peerConnected}
              value={draft}
              onChange={(e) => handleDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  inputRef.current?.blur();
                  onClose();
                }
              }}
            />
            <button
              type="submit"
              className="chat-send-btn"
              disabled={!peerConnected || !draft.trim()}
              title="Send"
            >
              <PaperPlaneRightIcon size={16} weight="fill" />
            </button>
          </form>
        </aside>
      )}
    </>
  );
}