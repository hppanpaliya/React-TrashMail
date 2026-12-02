import { useEffect, useRef, useState } from "react";
import api, { isCanceled } from "../../../api";
import { createEmailDocument } from "../../../utils/emailDocument";
import { formatAbsoluteTime } from "../../../utils/time";
import Button from "../../ui/Button";
import Input from "../../ui/Input";
import Select from "../../ui/Select";

const MAX_SIZE = 1024 * 1024;
const formats = [{ value: "html", label: "HTML" }, { value: "text", label: "Plain text" }];

export default function EmlPreview() {
  const [preview, setPreview] = useState(null);
  const [format, setFormat] = useState("html");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  function clearPreview() {
    setPreview(null);
    setError("");
  }

  async function previewFile(event) {
    event.preventDefault();
    clearPreview();
    const file = new FormData(event.currentTarget).get("message");
    if (!file?.size || !/\.eml$/i.test(file.name)) {
      setError("Choose a non-empty .eml file.");
      return;
    }
    if (file.size > MAX_SIZE) {
      setError("Choose an .eml file up to 1 MB.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const { data } = await api.post("/api/eml-preview", file, {
        headers: { "Content-Type": "message/rfc822" },
        signal: controller.signal,
      });
      setPreview(data);
      setFormat(data.html ? "html" : "text");
    } catch (requestError) {
      if (!isCanceled(requestError)) setError(requestError.response?.data?.error || "Could not preview this .eml file.");
    } finally {
      request.current = null;
      setLoading(false);
    }
  }

  return (
    <section className="mt-8 grid gap-4" aria-labelledby="eml-preview-heading">
      <h2 id="eml-preview-heading" className="text-xl font-semibold text-ink">Test tools</h2>
      <div className="glass min-w-0 rounded-3xl p-5 shadow-card sm:p-6">
        <h3 className="font-semibold text-ink">Preview an .eml file</h3>
        <p className="mt-1 text-sm text-muted">Upload a test message up to 1 MB to this JSMails instance for a temporary preview. JSMails discards the file after parsing and blocks remote images in the preview.</p>
        <form className="mt-4 grid gap-3" onSubmit={previewFile} onReset={clearPreview}>
          <Input
            label=".eml file"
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
              {loading ? "Reading file…" : "Preview file"}
            </Button>
            {(preview || error) && <Button type="reset" className="min-h-11">Clear file</Button>}
          </div>
        </form>
        {error && <p className="mt-3 text-sm text-danger" role="alert">{error}</p>}
        {preview && (
          <div className="mt-4 grid gap-3 break-words border-t border-hairline pt-4">
            <h4 className="font-semibold text-ink" aria-live="polite">{preview.subject || "No subject"}</h4>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm text-muted">
              {preview.from && <><dt>From</dt><dd className="min-w-0">{preview.from}</dd></>}
              {preview.to && <><dt>To</dt><dd className="min-w-0">{preview.to}</dd></>}
              {preview.date && <><dt>Date</dt><dd>{formatAbsoluteTime(preview.date)}</dd></>}
              {preview.attachmentCount > 0 && <><dt>Attachments</dt><dd>{preview.attachmentCount}</dd></>}
            </dl>
            {preview.html && preview.text && (
              <Select label="Preview format" options={formats} value={format} onChange={(event) => setFormat(event.target.value)} className="w-fit" />
            )}
            {format === "html" ? (
              <div className="overflow-hidden rounded-xl bg-white p-2 text-black">
                <iframe
                  title="Test email content"
                  sandbox=""
                  referrerPolicy="no-referrer"
                  className="block h-[clamp(14rem,56dvh,36rem)] w-full border-0"
                  srcDoc={createEmailDocument(preview.html)}
                />
              </div>
            ) : (
              <pre className="max-h-[36rem] overflow-auto whitespace-pre-wrap break-words rounded-xl bg-raised p-3 text-sm text-ink">
                {preview.text || "No message body"}
              </pre>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
