import { useLocale } from "../../../context/LocaleContext";
import { useEffect, useRef, useState } from "react";
import api, { isCanceled } from "../../../api";
import { useAuth } from "../../../context/AuthContext";
import { createEmailDocument, hasRemoteEmailImages } from "../../../utils/emailDocument";
import { formatAbsoluteTime } from "../../../utils/time";
import Button from "../../ui/Button";
import EmailImageDetails from "../../common/EmailImageDetails";
import Input from "../../ui/Input";
import Select from "../../ui/Select";

const testInboxPath = "/api/eml-preview/test-inbox";
const uploadOptions = { headers: { "Content-Type": "message/rfc822" } };
const MAX_SIZE = 1024 * 1024;
const formats = [
  { value: "html", label: "HTML" },
  { value: "text", label: "Plain text" },
];

export default function EmlPreview() {
  const { demo } = useAuth() || {};
  const [fileToSave, setFileToSave] = useState(null);
  const [saved, setSaved] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [status, setStatus] = useState("");
  const { t } = useLocale();
  const [preview, setPreview] = useState(null);
  const [format, setFormat] = useState("html");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    api
      .get(testInboxPath, { signal: controller.signal })
      .then(({ data }) => setSaved(Array.isArray(data) ? data : []))
      .catch((err) => {
        if (!isCanceled(err)) setError("Could not load your test inbox.");
      });
    return () => {
      controller.abort();
      request.current?.abort();
    };
  }, []);

  function clearPreview() {
    setPreview(null);
    setFileToSave(null);
    setSelectedId(null);
    setError("");
    setStatus("");
  }

  function showMessage(data) {
    setPreview(data);
    setFormat(data.html ? "html" : "text");
  }

  async function withRequest(action, failure) {
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    setStatus("");
    try {
      await action(controller.signal);
    } catch (err) {
      if (!isCanceled(err)) setError(err.response?.data?.error || failure);
    } finally {
      request.current = null;
      setLoading(false);
    }
  }

  async function previewFile(event) {
    event.preventDefault();
    clearPreview();
    const file = event.currentTarget.elements.namedItem("message")?.files?.[0];
    if (!file?.size || !/\.eml$/i.test(file.name)) {
      setError("Choose a non-empty .eml file.");
      return;
    }
    if (file.size > MAX_SIZE) {
      setError("Choose an .eml file up to 1 MB.");
      return;
    }
    await withRequest(async (signal) => {
      const { data } = await api.post("/api/eml-preview", file, { ...uploadOptions, signal });
      showMessage(data);
      setFileToSave(file);
    }, "Could not preview this .eml file.");
  }

  async function save() {
    await withRequest(async (signal) => {
      const result = await api.post(testInboxPath, fileToSave, { ...uploadOptions, signal });
      const message = result.data;
      setSaved((current) => [message, ...current.filter((item) => item.id !== message.id)]);
      setSelectedId(message.id);
      setFileToSave(null);
      setStatus(result.status === 200 ? "This message is already in your test inbox." : "Saved to your test inbox.");
    }, "Could not save this message.");
  }

  async function openSaved(id) {
    await withRequest(async (signal) => {
      const { data } = await api.get(`${testInboxPath}/${id}`, { signal });
      showMessage(data);
      setFileToSave(null);
      setSelectedId(id);
    }, "Could not open this saved message.");
  }

  async function removeSaved(id) {
    await withRequest(async (signal) => {
      await api.delete(`${testInboxPath}/${id}`, { signal });
      setSaved((items) => items.filter((item) => item.id !== id));
      if (id === selectedId) clearPreview();
      setStatus("Test message deleted.");
    }, "Could not delete this test message.");
  }

  return (
    <section className="mt-8 grid gap-4" aria-labelledby="eml-preview-heading">
      <h2 id="eml-preview-heading" className="text-xl font-semibold text-ink">
        {t("Test tools")}
      </h2>
      <div className="glass min-w-0 rounded-3xl p-5 shadow-card sm:p-6">
        <h3 className="font-semibold text-ink">{t("Preview an .eml file")}</h3>
        <p className="mt-1 text-sm text-muted">
          {demo ? "Preview a test message up to 1 MB in this browser. Saved previews are available in the test inbox for this demo session."
            : "Upload a test message up to 1 MB to this React Trash Mail instance for a temporary preview. React Trash Mail blocks remote images. Save a preview to keep it in your test inbox for seven days."}
        </p>
        <form className="mt-4 grid gap-3" onSubmit={previewFile} onReset={clearPreview}>
          <Input
            label={t(".eml file")}
            type="file"
            name="message"
            accept=".eml,message/rfc822"
            className="min-w-0"
            inputClassName="h-auto min-h-11 py-2 file:mr-2 file:text-ink"
            required
            disabled={loading}
            onChange={clearPreview}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" className="min-h-11" disabled={loading}>
              {t(loading ? "Reading file…" : "Preview file")}
            </Button>
            {(preview || error) && (
              <Button type="reset" className="min-h-11" disabled={loading}>
                {t("Clear file")}
              </Button>
            )}
          </div>
        </form>
        {status && (
          <p className="mt-3 text-sm text-muted" role="status">
            {status}
          </p>
        )}
        {error && (
          <p className="mt-3 text-sm text-danger" role="alert">
            {error}
          </p>
        )}
        {preview && (
          <div className="mt-4 grid gap-3 break-words border-t border-hairline pt-4">
            <h4 className="font-semibold text-ink" aria-live="polite">
              {preview.subject || "No subject"}
            </h4>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm text-muted">
              {preview.from && (
                <>
                  <dt>From</dt>
                  <dd className="min-w-0">{preview.from}</dd>
                </>
              )}
              {preview.to && (
                <>
                  <dt>To</dt>
                  <dd className="min-w-0">{preview.to}</dd>
                </>
              )}
              {preview.date && (
                <>
                  <dt>Date</dt>
                  <dd>{formatAbsoluteTime(preview.date)}</dd>
                </>
              )}
              {preview.attachmentCount > 0 && (
                <>
                  <dt>Attachments</dt>
                  <dd>
                    {preview.attachmentCount}
                    {preview.attachmentNames?.length > 0 && ` · ${preview.attachmentNames.join(", ")}`}
                  </dd>
                </>
              )}
            </dl>
            {fileToSave && (
              <Button className="w-fit" type="button" variant="outline" onClick={save} disabled={loading}>
                Save to my test inbox
              </Button>
            )}
            {preview.html && preview.text && (
              <Select label="Preview format" options={formats} value={format} onChange={(event) => setFormat(event.target.value)} className="w-fit" />
            )}
            {format === "html" ? (
              <>
                <EmailImageDetails details={preview.imageDetails} remoteBlocked={preview.imageDetails?.remote || hasRemoteEmailImages(preview.html)} />
                <div className="overflow-hidden rounded-xl bg-white p-2 text-black">
                  <iframe
                    title="Test email content"
                    sandbox=""
                    referrerPolicy="no-referrer"
                    className="block h-[clamp(14rem,56dvh,36rem)] w-full border-0"
                    srcDoc={createEmailDocument(preview.html)}
                  />
                </div>
              </>
            ) : (
              <pre className="max-h-[36rem] overflow-auto whitespace-pre-wrap break-words rounded-xl bg-raised p-3 text-sm text-ink">
                {preview.text || "No message body"}
              </pre>
            )}
          </div>
        )}
      </div>
      <div className="glass min-w-0 rounded-3xl p-5 shadow-card sm:p-6">
        <h3 className="font-semibold text-ink">My test inbox</h3>
        {saved.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No saved test messages.</p>
        ) : (
          <ul className="mt-3 divide-y divide-hairline">
            {saved.map(({ id, subject, from, expiresAt }) => (
              <li key={id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-pressed={id === selectedId}
                    onClick={() => void openSaved(id)}
                    disabled={loading}
                  >
                    <span className="truncate">{subject || "No subject"}</span>
                  </Button>
                  <p className="truncate text-xs text-muted">
                    {from}
                    {expiresAt && ` · Expires ${formatAbsoluteTime(expiresAt)}`}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="dangerOutline"
                  aria-label={`Delete ${subject || "test message"}`}
                  onClick={() => void removeSaved(id)}
                  disabled={loading}
                >
                  Delete
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
