import { useEffect, useRef, useState } from "react";
import { PaperPlaneRightIcon, XIcon } from "@phosphor-icons/react";
import { ChatMessage } from "../types/sync";

interface Props {
  isOpen: boolean;
  peerConnected: boolean;
  peerName: string | null;
  messages: ChatMessage[];
  whisper: ChatMessage | null;
  onSend: (text: string) => Promise<void>;
  onClose: () => void;
  onOpen: () => void;
}

const QUICK_REACTIONS = ["🍿", "😂", "😱", "❤️", "🔥"];

export function ChatDrawer({
  isOpen,
  peerConnected,
  peerName,
  messages,
  whisper,
  onSend,
  onClose,
  onOpen,
}: Props) {
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [isOpen, messages.length]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    const msg = draft;
    setDraft("");
    await onSend(msg);
  };

  return (
    <>
      {/* Subtle whisper bubble when chat drawer is closed */}
      {!isOpen && whisper && (
        <button
          className="chat-whisper-bubble"
          onClick={(e) => {
            e.stopPropagation();
            onOpen();
          }}
          title="Click to open chat"
        >
          <span className="whisper-sender">{whisper.sender}</span>
          <span className="whisper-text">{whisper.text}</span>
        </button>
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
            {messages.length === 0 ? (
              <div className="chat-empty">
                {peerConnected
                  ? "Messages are live P2P only — never saved anywhere."
                  : "Invite a friend to start chatting."}
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`chat-msg ${m.isSelf ? "self" : "peer"}`}
                >
                  {!m.isSelf && <span className="chat-author">{m.sender}</span>}
                  <div className="chat-bubble">{m.text}</div>
                </div>
              ))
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
              onChange={(e) => setDraft(e.target.value)}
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