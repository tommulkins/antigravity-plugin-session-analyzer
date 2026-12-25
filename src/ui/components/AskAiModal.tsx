import { useEffect, useState } from "react";
import type { AskAiPromptResult } from "../../shared/types.js";

interface AskAiModalProps {
  readonly promptResult: AskAiPromptResult;
  readonly canStartChat: boolean;
  readonly onCopyText: (text: string) => Promise<boolean>;
  readonly onStartChat: (title: string, prompt: string) => Promise<string>;
  readonly onClose: () => void;
}

export function AskAiModal({
  promptResult,
  canStartChat,
  onCopyText,
  onStartChat,
  onClose,
}: AskAiModalProps) {
  const [text, setText] = useState(promptResult.prompt);
  const [status, setStatus] = useState<string>("");
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleCopy = async () => {
    const ok = await onCopyText(text);
    setStatus(
      ok
        ? "Copied prompt to clipboard. Paste into a fresh Antigravity chat."
        : "Clipboard copy unavailable — select the text above and press Cmd+C.",
    );
  };

  const handleStart = async () => {
    setStarting(true);
    try {
      const msg = await onStartChat(promptResult.title, text);
      setStatus(msg);
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={promptResult.title}>
      <div className="modal-box">
        <div className="row-between">
          <strong>{promptResult.title}</strong>
          <button type="button" className="ghost" onClick={onClose}>
            Close
          </button>
        </div>
        <div style={{ fontSize: 12, color: "var(--fg-2)" }}>
          Secret-redacted forensic prompt referencing the bundled{" "}
          <span className="mono">session-retro</span> skill.{" "}
          {canStartChat
            ? "Edit freely before copying or starting a new chat."
            : "Copy and paste into a new Antigravity chat (direct launch is available when opened in a conversation's side pane)."}
        </div>
        <textarea value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row-between">
          <div style={{ fontSize: 12, color: "var(--accent)" }}>{status}</div>
          <div className="row">
            <button
              type="button"
              className={canStartChat ? "" : "primary"}
              onClick={() => void handleCopy()}
            >
              Copy Prompt
            </button>
            {canStartChat && (
              <button
                type="button"
                className="primary"
                onClick={() => void handleStart()}
                disabled={starting}
              >
                {starting ? "Starting..." : "Start Analysis Chat"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
