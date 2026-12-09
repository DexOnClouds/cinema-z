import { useState } from "react";
import { CheckIcon, PencilSimpleIcon } from "@phosphor-icons/react";

interface Props {
  name: string;
  suffix?: string;
  className?: string;
  dotOnline?: boolean;
  onRename: (nextName: string) => void;
}

export function UserNamePill({
  name,
  suffix,
  className = "",
  dotOnline = false,
  onRename,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);

  const commit = () => {
    const cleaned = draft.trim().slice(0, 20);
    if (cleaned && cleaned !== name) {
      onRename(cleaned);
    } else {
      setDraft(name);
    }
    setEditing(false);
  };

  if (editing) {
    return (
      <div className={`username-edit-wrap ${className}`} onClick={(e) => e.stopPropagation()}>
        <input
          className="username-input"
          value={draft}
          maxLength={20}
          autoFocus
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") {
              setDraft(name);
              setEditing(false);
            }
          }}
        />
        <button className="username-save-btn" onMouseDown={commit} title="Save name">
          <CheckIcon size={13} weight="bold" />
        </button>
      </div>
    );
  }

  return (
    <button
      className={`username-pill ${className}`}
      onClick={(e) => {
        e.stopPropagation();
        setDraft(name);
        setEditing(true);
      }}
      title="Click to rename"
    >
      {dotOnline && <span className="seat-dot online" />}
      <span>
        {name}
        {suffix ? ` ${suffix}` : ""}
      </span>
      <PencilSimpleIcon size={12} weight="bold" className="rename-icon" />
    </button>
  );
}