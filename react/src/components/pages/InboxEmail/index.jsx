import { useLocale } from "../../../context/LocaleContext";
import ReplyToSender from "../../common/ReplyToSender";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams, useNavigate } from "react-router-dom";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, Info, Download, Trash2, Paperclip } from "lucide-react";
import ConfirmModal from "../../common/ConfirmModal";
import AttachmentItem from "../../common/AttachmentItem";
import EmailImageDetails from "../../common/EmailImageDetails";
import EmailViewSkeleton from "../../common/EmailViewSkeleton";
import ExpiryChip from "../../common/ExpiryChip";
import MessageLabels from "../../common/MessageLabels";
import IconButton from "../../ui/IconButton";
import Button from "../../ui/Button";
import { useAuth } from "../../../context/AuthContext";
import { useSnackbar } from "../../../context/SnackbarContext";
import api from "../../../api";
import { downloadBlob } from "../../../utils/download";
import { formatAbsoluteTime, formatRelativeTime } from "../../../utils/time";
import { cx } from "../../../utils/cx";
import { createEmailDocument, hasRemoteEmailImages } from "../../../utils/emailDocument";
import { inboxPath } from "../../../utils/routes";

const VIEW_MODES = [
  { value: "html", label: "HTML" },
  { value: "text", label: "Text" },
  { value: "original", label: "HTML source" },
];

function inspectEmailDocument(html, remote) {
  if (!html) return { compact: false, hasRemoteImages: false };

  const hasRemoteImages = remote || hasRemoteEmailImages(html);
  // shortcut: estimate short messages from inert markup, expand the reader if a sender's layout needs more space
  if (html.length > 16000) return { compact: false, hasRemoteImages };

  const template = document.createElement("template");
  template.innerHTML = html;
  const content = template.content;
  content.querySelectorAll("style, title").forEach((element) => element.remove());
  const compact =
    !hasRemoteImages &&
    !content.querySelector("img, [height], [background], table table") &&
    content.querySelectorAll("p, div, br, li, tr, blockquote, h1, h2, h3").length <= 7 &&
    content.textContent.replace(/\s+/g, " ").trim().length <= 280;
  return { compact, hasRemoteImages };
}

const InboxEmail = () => {
  const { t } = useLocale();
  const { emailId, email_id } = useParams();
  const { state } = useLocation();
  const backTo = state?.returnTo === "/all" ? "/all" : inboxPath(emailId);
  const backLabel = backTo === "/all" ? "Back to All Mail" : "Back to inbox";
  const messageUrl = `/api/email/${encodeURIComponent(emailId)}/${email_id}`;
  const [mailboxRole, setMailboxRole] = useState(null);
  const [emailData, setEmailData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showHeaders, setShowHeaders] = useState(false);
  const [viewMode, setViewMode] = useState("html");
  const [openDeleteModal, setOpenDeleteModal] = useState(false);
  const [loadRemote, setLoadRemote] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const headingRef = useRef(null);
  const { token, mailListHistory, demo } = useAuth();
  const showSnackbar = useSnackbar();
  const reduceMotion = useReducedMotion();
  const navigate = useNavigate();
  const canReturnToList = mailListHistory?.has(state?.mailListKey);

  const handleBack = (event) => {
    if (!canReturnToList || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(-1);
  };

  useEffect(() => {
    if (!token && !demo) return undefined;

    const controller = new AbortController();

    const fetchEmailData = async () => {
      setLoading(true);
      setError(null);
      setLoadRemote(false);
      setExpanded(false);
      setShowHeaders(false);
      setViewMode("html");
      try {
        const response = await api.get(messageUrl, { signal: controller.signal });
        setMailboxRole(response.headers?.["x-mailbox-role"]);
        setEmailData(response.data?.[0] || null);
        setLoading(false);
      } catch (err) {
        if (err?.code === "ERR_CANCELED" || err?.name === "CanceledError") return;
        console.error("Error fetching email data:", err);
        setError("Could not load this email.");
        setLoading(false);
      }
    };

    fetchEmailData();

    return () => controller.abort();
  }, [messageUrl, token, demo]);

  useEffect(() => {
    if (!loading && emailData) headingRef.current?.focus();
  }, [loading, emailData]);

  const emailAttachments = emailData?.attachments || [];
  const emailHeaders = emailData?.headerLines;
  const toHeader = emailData?.to?.text?.trim();
  const demoImageHtml = demo && emailData?.demoImageHtml;
  const { compact, hasRemoteImages } = useMemo(
    () => inspectEmailDocument(emailData?.html, emailData?.imageDetails?.remote),
    [emailData?.html, emailData?.imageDetails?.remote],
  );

  const handleDeleteEmail = async () => {
    try {
      await api.delete(messageUrl);
      if (canReturnToList) {
        navigate(-1);
      } else {
        navigate(backTo, { replace: true });
      }
    } catch (err) {
      console.error("Error deleting email:", err);
      showSnackbar("Failed to delete email", "error");
    }
  };

  const handleDownloadRaw = async () => {
    try {
      const response = await api.get(`${messageUrl}/raw`, { responseType: "blob" });
      const safeName = (emailData?.subject || email_id).replace(/[^a-zA-Z0-9-_ ]/g, "").trim() || email_id;
      downloadBlob(response.data, `${safeName}.eml`);
    } catch (err) {
      if (err.response && err.response.status === 404) {
        showSnackbar("Raw source is not available for this email", "info");
      } else {
        console.error("Error downloading raw email:", err);
        showSnackbar("Failed to download raw email", "error");
      }
    }
  };

  const containerVariants = {
    initial: { opacity: reduceMotion ? 1 : 0 },
    animate: {
      opacity: 1,
      transition: {
        delayChildren: reduceMotion ? 0 : 0.05,
        staggerChildren: reduceMotion ? 0 : 0.06,
      },
    },
  };

  const childVariants = {
    initial: { opacity: reduceMotion ? 1 : 0, y: reduceMotion ? 0 : -10 },
    animate: { opacity: 1, y: 0, transition: { duration: 0.2, ease: "easeOut" } },
  };

  const availableModes = VIEW_MODES.filter((mode) => {
    if (mode.value === "text") return Boolean(emailData?.text);
    if (mode.value === "original") return Boolean(emailData?.htmlOriginal);
    return Boolean(emailData?.html);
  });
  const from = emailData?.from;
  const sender = from?.value?.[0]?.name || from?.value?.[0]?.address || from?.text?.trim() || t("Unknown sender");
  const activeMode = availableModes.find((mode) => mode.value === viewMode)?.value ?? availableModes[0]?.value;

  return (
    <div className="pt-2">
      <Link to={backTo} onClick={handleBack} className="mb-3 inline-flex min-h-9 items-center gap-2 rounded-md text-sm font-medium text-muted hover:text-ink focus-ring">
        <ArrowLeft aria-hidden="true" className="h-4 w-4 rtl:rotate-180" />
        {t(backLabel)}
      </Link>
      <div className="glass overflow-hidden rounded-2xl shadow-card">
        {loading ? (
          <EmailViewSkeleton />
        ) : error ? (
          <div className="p-8 text-center">
            <p className="text-sm text-danger">{t(error)}</p>
          </div>
        ) : (
          <motion.div variants={containerVariants} initial="initial" animate="animate">
            <motion.div variants={childVariants} className="px-4 pt-4 sm:px-6 sm:pt-5">
              <h1 ref={headingRef} tabIndex={-1} className="break-words text-lg font-semibold leading-snug text-ink outline-none sm:text-xl">
                <bdi>{emailData?.subject || t("No Subject")}</bdi>
              </h1>
              <details className="mt-1 text-[13px] text-muted">
                <summary className="min-h-11 cursor-pointer rounded-md py-3 leading-5 focus-ring">
                  <span className="font-medium text-ink"><bdi>{sender}</bdi></span>
                  {emailData?.date && <span> · {formatRelativeTime(emailData.date)}</span>}
                  <span className="ms-2 text-accent">{t("Details")}</span>
                </summary>
                <dl className="mb-3 flex flex-col gap-1">
                {from?.text && <div className="flex gap-2">
                  <dt className="w-20 shrink-0 font-medium text-faint">{t("From")}</dt>
                  <dd className="min-w-0 break-all"><bdi>{from.text}</bdi></dd>
                </div>}
                <div className="flex gap-2">
                  <dt className="w-20 shrink-0 font-medium text-faint">{t(toHeader ? "To" : "Delivered to")}</dt>
                  <dd className="min-w-0 break-words"><bdi>{toHeader || emailData?.emailId || emailId}</bdi></dd>
                </div>
                <div className="flex items-center gap-2">
                  <dt className="w-20 shrink-0 font-medium text-faint">{t("Date")}</dt>
                  <dd className="tabular-nums flex min-w-0 flex-wrap items-center gap-2">
                    {emailData?.date ? `${formatAbsoluteTime(emailData.date)} (${formatRelativeTime(emailData.date)})` : t("No Date")}
                    <ExpiryChip date={emailData?.date} />
                  </dd>
                </div>
                </dl>
              </details>
            </motion.div>

            {/* Action toolbar */}
            <motion.div
              variants={childVariants}
              className="flex flex-wrap items-center justify-between gap-1 border-y border-hairline bg-raised px-2 py-1.5 sm:px-6"
            >
              {availableModes.length > 0 && (
                <div role="group" aria-label={t("View mode")} className="flex overflow-hidden rounded-lg border border-hairline">
                  {availableModes.map((mode) => (
                    <button
                      key={mode.value}
                      type="button"
                      onClick={() => setViewMode(mode.value)}
                      aria-pressed={activeMode === mode.value}
                      className={cx(
                        "min-h-10 cursor-pointer px-2 py-1.5 text-xs sm:min-h-8 sm:px-3 font-medium transition-colors duration-150 focus-ring",
                        activeMode === mode.value ? "bg-accent text-accent-ink" : "text-muted hover:bg-raised hover:text-ink",
                        mode.value === "original" && activeMode !== "original" && "text-warning"
                      )}
                    >
                      {t(mode.label)}
                    </button>
                  ))}
                </div>
              )}

              <div className="ms-auto flex items-center">
                <MessageLabels messageUrl={messageUrl} initialLabels={emailData?.labels || []} />
                <IconButton
                  label={t(showHeaders ? "Hide email headers" : "Show email headers")}
                  size="sm"
                  tone={showHeaders ? "accent" : "default"}
                  onClick={() => setShowHeaders((prev) => !prev)}
                >
                  <Info />
                </IconButton>
                <IconButton label={t("Download raw email (.eml)")} size="sm" onClick={handleDownloadRaw}>
                  <Download />
                </IconButton>
                {mailboxRole === "owner" && emailData.replyRecipient && (
                  <ReplyToSender key={messageUrl} messageUrl={messageUrl} recipient={emailData.replyRecipient}
                    onResult={(status) => setEmailData((current) => current?._id === email_id ? { ...current, replyRecipient: null, replyStatus: status } : current)} />
                )}
                {mailboxRole !== "reader" && <Button aria-label={t("Delete")} variant="dangerOutline" size="sm" onClick={() => setOpenDeleteModal(true)}>
                  <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{t("Delete")}</span>
                </Button>}
              </div>
            </motion.div>

            {emailData.replyStatus && (
              <p role="status" className="text-sm text-muted">
                {emailData.replyStatus === "accepted"
                  ? demo ? "Sample reply recorded." : "The relay accepted your reply."
                  : "A reply was attempted. Relay acceptance is unconfirmed."}
              </p>
            )}

            {/* Headers (collapsible) */}
            {showHeaders && (
              <motion.div
                initial={reduceMotion ? {} : { opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                className="overflow-hidden border-b border-hairline bg-raised"
              >
                <div className="max-h-52 overflow-auto px-4 py-3 sm:px-6">
                  <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-faint">{t("Email headers")}</h2>
                  {emailHeaders && emailHeaders.length > 0 ? (
                    emailHeaders.map((header, i) => {
                      const line = header.line || "";
                      const sep = line.indexOf(":");
                      return (
                        <p key={i} className="break-all font-mono text-[11px] leading-relaxed text-muted">
                          <strong className="text-ink">{sep > 0 ? line.slice(0, sep) : line}</strong>
                          {sep > 0 && `: ${line.slice(sep + 1).trim()}`}
                        </p>
                      );
                    })
                  ) : (
                    <p className="text-xs text-muted">{t("No Headers")}</p>
                  )}
                </div>
              </motion.div>
            )}

            {/* Email content */}
            <motion.div variants={childVariants} className="p-3 sm:p-6">
              {activeMode !== "html" ? (
                <pre className="max-h-[36rem] overflow-auto whitespace-pre-wrap break-words rounded-xl bg-raised p-4 font-mono text-[13px] leading-relaxed text-ink">
                  {(activeMode === "original" ? emailData?.htmlOriginal : emailData?.text) || t("No Message")}
                </pre>
              ) : (
                <>
                  <div className="mb-2 flex flex-wrap justify-between gap-2">
                    {hasRemoteImages && (!demo || demoImageHtml) && (
                      <Button variant="outline" size="sm" onClick={() => setLoadRemote((value) => !value)}>
                        {t(loadRemote ? "Hide remote images" : "Show remote images")}
                      </Button>
                    )}
                    {demoImageHtml && <span className="self-center text-xs text-muted">Demo loads a bundled image.</span>}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="ms-auto"
                      aria-controls="email-content"
                      aria-expanded={expanded}
                      onClick={() => setExpanded((value) => !value)}
                    >
                      {t(expanded ? "Reduce reader height" : "Expand reader")}
                    </Button>
                  </div>
                  <EmailImageDetails details={emailData.imageDetails} remoteBlocked={hasRemoteImages && !loadRemote} />
                  <div className="overflow-hidden rounded-xl bg-white p-2 text-black sm:p-4">
                    <iframe
                      id="email-content"
                      title={t("Email content")}
                      className={cx(
                        "block w-full border-0",
                        expanded ? "h-[min(115dvh,80rem)]" : compact ? "h-44 sm:h-36" : "h-[clamp(16rem,62dvh,48rem)]"
                      )}
                      sandbox={demo ? "" : "allow-popups allow-popups-to-escape-sandbox"}
                      referrerPolicy="no-referrer"
                      srcDoc={createEmailDocument((loadRemote && demoImageHtml) || emailData.html, loadRemote && !demo)}
                    />
                  </div>
                </>
              )}
            </motion.div>

            {/* Attachments */}
            {emailAttachments.length > 0 && (
              <motion.div variants={childVariants} className="border-t border-hairline px-4 py-4 sm:px-6">
                <h2 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-ink">
                  <Paperclip aria-hidden="true" className="h-4 w-4" />
                  {t("Attachments ({count})", { count: emailAttachments.length })}
                </h2>
                <div className="flex flex-wrap items-start gap-3">
                  {emailAttachments.map((attachment, i) => (
                    <AttachmentItem key={`${attachment.directory}-${attachment.filename}-${i}`} attachment={attachment} />
                  ))}
                </div>
              </motion.div>
            )}
          </motion.div>
        )}
      </div>

      <ConfirmModal
        open={openDeleteModal}
        setOpen={setOpenDeleteModal}
        title={t("Delete Email")}
        body={t("Are you sure you want to delete this email?")}
        confirmText={t("Delete")}
        cancelText={t("Cancel")}
        onConfirm={() => {
          handleDeleteEmail();
          setOpenDeleteModal(false);
        }}
        onCancel={() => setOpenDeleteModal(false)}
      />
    </div>
  );
};

export default InboxEmail;
