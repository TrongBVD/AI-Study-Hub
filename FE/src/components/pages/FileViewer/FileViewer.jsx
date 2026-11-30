import { useEffect, useState } from "react";
import "./FileViewer.css";

function isOfficeDocument(fileName = "") {
  return /\.(docx|doc)$/i.test(fileName);
}

function isPlainTextDocument(fileName = "") {
  return /\.(txt|md|csv|json|sql|log)$/i.test(fileName);
}

/**
 * Decode text bytes accurately (UTF-8 by default, with UTF-16 BOM & legacy fallback)
 * so Vietnamese .txt files served without "; charset=utf-8" never render as mojibake.
 */
function decodeTextBuffer(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);

  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder("utf-16le").decode(bytes);
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder("utf-16be").decode(bytes);
    }
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("windows-1258").decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}

function FileViewer({
  documentUrl,
  documentName,
  displayName,
  backLabel = "",
  onBack,
}) {
  const isTextFile = isPlainTextDocument(documentName);
  const [textContent, setTextContent] = useState(null);
  const [textBlobUrl, setTextBlobUrl] = useState("");
  const [textLoading, setTextLoading] = useState(isTextFile);
  const [textFallbackToIframe, setTextFallbackToIframe] = useState(false);

  useEffect(() => {
    if (!isTextFile || !documentUrl) {
      setTextContent(null);
      setTextBlobUrl("");
      setTextLoading(false);
      setTextFallbackToIframe(false);
      return undefined;
    }

    let isMounted = true;
    let createdBlobUrl = "";
    const controller = new AbortController();

    async function loadPlainText() {
      try {
        setTextLoading(true);
        setTextFallbackToIframe(false);
        const response = await fetch(documentUrl, { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const buffer = await response.arrayBuffer();
        const decoded = decodeTextBuffer(buffer);
        if (!isMounted) return;

        // Build a UTF-8 Blob URL so "Open in new tab" also renders Vietnamese cleanly
        const utf8Blob = new Blob(["\uFEFF", decoded], {
          type: "text/plain;charset=utf-8",
        });
        createdBlobUrl = URL.createObjectURL(utf8Blob);

        setTextContent(decoded);
        setTextBlobUrl(createdBlobUrl);
      } catch (err) {
        if (!isMounted || err?.name === "AbortError") return;
        setTextFallbackToIframe(true);
      } finally {
        if (isMounted) {
          setTextLoading(false);
        }
      }
    }

    loadPlainText();

    return () => {
      isMounted = false;
      controller.abort();
      if (createdBlobUrl) {
        URL.revokeObjectURL(createdBlobUrl);
      }
    };
  }, [documentUrl, isTextFile]);

  const iframeSrc = isOfficeDocument(documentName)
    ? `https://docs.google.com/gview?url=${encodeURIComponent(documentUrl)}&embedded=true`
    : documentUrl;
  const openInNewTabHref = isTextFile && textBlobUrl ? textBlobUrl : iframeSrc;
  const shownName = displayName || documentName || "Document";

  return (
    <main className="file_viewer_container">
      <section className="file_preview_section">
        <header className="file_viewer_header">
          <div className="file_viewer_title">
            <h1>{shownName}</h1>
          </div>

          {backLabel && onBack && (
            <button
              type="button"
              className="file_viewer_back"
              onClick={onBack}
            >
              <i className="ti-arrow-left" aria-hidden="true"></i>
              {backLabel}
            </button>
          )}

          <a
            className="file_viewer_open"
            href={openInNewTabHref}
            target="_blank"
            rel="noreferrer"
          >
            <i className="ti-new-window"></i>
            Open in new tab
          </a>
        </header>

        <div className="file_viewer_frame_shell">
          {isTextFile && !textFallbackToIframe ? (
            textLoading ? (
              <div className="file_viewer_text_loading">
                Loading text preview...
              </div>
            ) : (
              <div className="file_viewer_text_shell">
                <pre className="file_viewer_text_content">{textContent}</pre>
              </div>
            )
          ) : (
            <iframe
              src={iframeSrc}
              title={`${shownName} preview`}
              width="100%"
              height="100%"
            />
          )}
        </div>
      </section>
    </main>
  );
}

export default FileViewer;
