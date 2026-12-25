import { useEffect, useState } from "react";
import type { FilePreviewPayload } from "../../shared/types.js";

interface FilePreviewModalProps {
  readonly preview: FilePreviewPayload;
  readonly selectedIde: string;
  readonly onSelectIde: (ideId: string) => void;
  readonly onOpenInIde: (fullPath: string, ideId: string) => Promise<string>;
  readonly onCopyText: (text: string) => Promise<boolean>;
  readonly onClose: () => void;
}

export function FilePreviewModal({
  preview,
  selectedIde,
  onSelectIde,
  onOpenInIde,
  onCopyText,
  onClose,
}: FilePreviewModalProps) {
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState("");
  const [opening, setOpening] = useState(false);

  const effectiveIde = preview.availableIdes.some((i) => i.id === selectedIde)
    ? selectedIde
    : (preview.availableIdes[0]?.id ?? "default");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleCopyPath = async () => {
    const ok = await onCopyText(preview.fullPath);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  const handleOpenInIde = async () => {
    setOpening(true);
    try {
      const msg = await onOpenInIde(preview.fullPath, effectiveIde);
      setStatus(msg);
    } finally {
      setOpening(false);
    }
  };

  const rows = preview.content
    ? preview.content.split("\n").map((text, idx) => ({ lineNo: idx + 1, text }))
    : [];

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`File preview: ${preview.path}`}
    >
      <div className="modal-box" style={{ maxWidth: 900, width: "92vw", maxHeight: "86vh" }}>
        <div className="row-between" style={{ gap: 12 }}>
          <strong
            className="mono"
            title={preview.fullPath}
            style={{
              fontSize: 12,
              minWidth: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {preview.path}
          </strong>
          <button
            type="button"
            className="ghost"
            onClick={onClose}
            aria-label="Close file preview"
            style={{ flexShrink: 0, padding: "2px 8px" }}
          >
            ✕
          </button>
        </div>

        <div
          className="row-between"
          style={{
            gap: 10,
            flexWrap: "wrap",
            paddingBottom: 6,
            borderBottom: "1px solid var(--border-2)",
          }}
        >
          <div style={{ fontSize: 11, color: "var(--fg-3)", minWidth: 0 }}>
            <span>
              Read-only secret-redacted preview
              {preview.truncated ? " · first 400 lines / 64 KB" : ""}
            </span>
            {status && <span style={{ color: "var(--accent)", marginLeft: 8 }}>{status}</span>}
          </div>

          <div className="row" style={{ flexWrap: "nowrap", flexShrink: 0, gap: 6 }}>
            <button type="button" onClick={() => void handleCopyPath()}>
              {copied ? "Copied path" : "Copy path"}
            </button>
            {preview.exists && (
              <>
                {preview.availableIdes.length > 1 && (
                  <select
                    aria-label="IDE target"
                    value={effectiveIde}
                    onChange={(e) => onSelectIde(e.target.value)}
                  >
                    {preview.availableIdes.map((ide) => (
                      <option key={ide.id} value={ide.id}>
                        {ide.label}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  className="primary"
                  disabled={opening}
                  onClick={() => void handleOpenInIde()}
                >
                  {opening ? "Opening…" : "Open in IDE"}
                </button>
              </>
            )}
          </div>
        </div>

        {preview.error ? (
          <div className="card" style={{ color: "var(--warn)", fontSize: 12 }}>
            {preview.error}
          </div>
        ) : (
          <div
            className="code-block"
            style={{
              flex: 1,
              minHeight: 240,
              maxHeight: "65vh",
              overflow: "auto",
              margin: 0,
              padding: "8px 10px",
              lineHeight: 1.5,
            }}
          >
            {rows.map((row) => (
              <div
                key={row.lineNo}
                style={{
                  display: "flex",
                  gap: 12,
                  whiteSpace: "pre",
                  fontFamily: "var(--font-mono)",
                }}
              >
                <span
                  style={{
                    minWidth: 36,
                    textAlign: "right",
                    color: "var(--fg-3)",
                    userSelect: "none",
                  }}
                >
                  {row.lineNo}
                </span>
                <span>{row.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
