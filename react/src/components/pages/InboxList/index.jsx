import { useLocale } from "../../../context/LocaleContext";
import { PrivateMailboxAccess } from "../../common/PrivateMailbox";
import PushButton from "../../common/PushButton";
import { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Copy, Download, QrCode, Trash2, Webhook, Watch } from "lucide-react";
import SingleEmailItem from "../../common/SingleEmailItem";
import InboxAccessButton from "../../common/InboxAccessButton";
import ConfirmModal from "../../common/ConfirmModal";
import NoEmailDisplay from "../../common/NoEmailDisplay";
import EmailListControls from "../../common/EmailListControls";
import QrCodeDialog from "../../common/QrCodeDialog";
import RecentInboxesMenu from "../../common/RecentInboxesMenu";
import ShareButton from "../../common/ShareButton";
import WebhookDialog from "../../common/WebhookDialog";
import IconButton from "../../ui/IconButton";
import Button from "../../ui/Button";
import Input from "../../ui/Input";
import Pagination from "../../ui/Pagination";
import { useAuth } from "../../../context/AuthContext";
import { useSnackbar } from "../../../context/SnackbarContext";
import api, { isCanceled } from "../../../api";
import { openSSE } from "../../../sse";
import useMailListState from "../../../hooks/useMailListState";
import useUnreadTitle from "../../../hooks/useUnreadTitle";
import { copyText } from "../../../utils/clipboard";
import { downloadBlob } from "../../../utils/download";
import { addRecentInbox } from "../../../utils/recentInboxes";
import { inboxExportPath, inboxPath, isPrivateMailbox, watchPath } from "../../../utils/routes";

const ITEMS_PER_PAGE = 50;
const MAX_EXPORT_SELECTION = 25;

const EmailList = () => {
  const { t } = useLocale();
  const { emailId } = useParams();
  const privateMailbox = isPrivateMailbox(emailId);
  const [access, setAccess] = useState(null);
  const role = access?.address === emailId ? access.role : undefined;
  const canRead = !privateMailbox || Boolean(role);
  const canManage = !privateMailbox || role === "owner";
  const [emailData, setEmailData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [openModal, setOpenModal] = useState(false);
  const [openDeleteAllModal, setOpenDeleteAllModal] = useState(false);
  const [openQrDialog, setOpenQrDialog] = useState(false);
  const [openWebhookDialog, setOpenWebhookDialog] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [selection, setSelection] = useState(null);
  const selectedIds = selection?.address === emailId ? selection.ids : [];
  const [emailToDelete, setEmailToDelete] = useState(null);
  const { token, demo } = useAuth();
  const showSnackbar = useSnackbar();

  const { searchTerm, setSearchTerm, debouncedSearch, filterRead, setFilterRead, sortBy, setSortBy, labelFilter, setLabelFilter, page, setPage, applyView, linkProps } =
    useMailListState(loading);
  const [labelDraft, setLabelDraft] = useState(labelFilter);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  const navigate = useNavigate();

  // Refs so the long-lived SSE connection can read current state without re-connecting.
  const queryRef = useRef({ page: 1, search: "", filter: "all", label: "", sort: "date-desc" });
  const emailIdsRef = useRef(new Set());

  useEffect(() => {
    queryRef.current = { page, search: debouncedSearch, filter: filterRead, label: labelFilter, sort: sortBy };
  }, [page, debouncedSearch, filterRead, labelFilter, sortBy]);

  useEffect(() => {
    emailIdsRef.current = new Set(emailData.map((email) => email._id));
  }, [emailData]);

  // Track this inbox as recently visited.
  useEffect(() => {
    if (!demo) addRecentInbox(emailId);
  }, [emailId, demo]);

  // Unread badge in the document title, driven by fetched data + SSE.
  const unreadCount = emailData.filter((email) => !email.readStatus).length;
  useUnreadTitle(unreadCount, demo ? "JSMails demo" : undefined);

  // Query signature: a query change while on page > 1 resets the page first
  // and skips the fetch for the stale page, so exactly one request fires.
  const querySig = JSON.stringify([debouncedSearch, filterRead, labelFilter, sortBy]);
  const lastSigRef = useRef(querySig);

  // Fetching: keyed on page + query state, with cancellation.
  useEffect(() => {
    if (!token && !demo) return undefined;

    if (lastSigRef.current !== querySig && page !== 1) {
      lastSigRef.current = querySig;
      setPage(1);
      return undefined; // no fetch for the stale page
    }
    lastSigRef.current = querySig;

    const controller = new AbortController();
    const [sortField, sortOrder] = sortBy.split("-");

    const fetchEmails = async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await api.get(`/api/emails-list/${encodeURIComponent(emailId)}`, {
          params: {
            page,
            limit: ITEMS_PER_PAGE,
            search: debouncedSearch || undefined,
            filter: filterRead,
            label: labelFilter || undefined,
            sortBy: sortField,
            sortOrder,
          },
          signal: controller.signal,
        });
        setAccess({ address: emailId, role: response.headers["x-mailbox-role"] });
        const pages = parseInt(response.headers["x-total-pages"]) || 1;
        if (page > pages) {
          setPage(pages);
          return;
        }
        setEmailData(Array.isArray(response.data) ? response.data : []);
        setTotalCount(parseInt(response.headers["x-total-count"]) || 0);
        setTotalPages(pages);
        setLoading(false);
      } catch (err) {
        if (isCanceled(err)) return;
        setAccess(null);
        if (!privateMailbox && err.response?.status === 404) {
          // Older backends signalled an empty inbox with a 404.
          setEmailData([]);
          setTotalCount(0);
          setTotalPages(1);
        } else {
          console.error("Error fetching email data:", err);
          setEmailData([]);
          setError(err.response?.data?.message || err.response?.data?.error || "Could not load this inbox. Please try again.");
        }
        setLoading(false);
      }
    };

    fetchEmails();

    return () => controller.abort();
  }, [emailId, token, demo, page, debouncedSearch, filterRead, labelFilter, sortBy, querySig, setPage, privateMailbox]);

  // SSE lifecycle: keyed on emailId/token only. Token travels in the
  // x-auth-token header (openSSE), never the URL.
  useEffect(() => {
    if (!token || !emailId) return undefined;

    const close = openSSE(`/api/sse/${encodeURIComponent(emailId)}`, {
      onData: (newEmail) => {
        if (!newEmail._id || emailIdsRef.current.has(newEmail._id)) return;

        const { page: currentPage, search, filter, label, sort } = queryRef.current;
        // Only splice new mail into the default (unfiltered, newest-first) view.
        if (search || label || filter === "read") return;

        setTotalCount((prev) => {
          const next = prev + 1;
          setTotalPages(Math.max(1, Math.ceil(next / ITEMS_PER_PAGE)));
          return next;
        });
        if (currentPage === 1 && sort === "date-desc") {
          setEmailData((prev) => {
            if (prev.some((email) => email._id === newEmail._id)) return prev;
            return [newEmail, ...prev].slice(0, ITEMS_PER_PAGE);
          });
        }
      },
    });

    return close;
  }, [emailId, token]);

  const confirmDeleteEmail = (email) => {
    setEmailToDelete(email);
    setOpenModal(true);
  };

  const handleCopyAddress = async () => {
    const ok = await copyText(emailId);
    showSnackbar(ok ? "Copied!" : "Could not copy address", ok ? "success" : "error");
  };

  const handleDeleteEmail = async (email) => {
    if (!email) return;
    try {
      await api.delete(`/api/email/${encodeURIComponent(emailId)}/${email._id}`);
      setEmailData((prev) => prev.filter((item) => item._id !== email._id));
      setSelection((prev) => prev?.address === emailId ? { ...prev, ids: prev.ids.filter((id) => id !== email._id) } : prev);
      setTotalCount((prev) => {
        const next = Math.max(0, prev - 1);
        setTotalPages(Math.max(1, Math.ceil(next / ITEMS_PER_PAGE)));
        return next;
      });
      showSnackbar("Email deleted", "success");
    } catch (err) {
      console.error("Error deleting email:", err);
      showSnackbar("Failed to delete email", "error");
    }
  };

  const handleDeleteAll = async () => {
    try {
      const response = await api.delete(`/api/emails/${encodeURIComponent(emailId)}`);
      setEmailData([]);
      setSelection(null);
      setTotalCount(0);
      setTotalPages(1);
      setPage(1);
      const deletedCount = response.data?.deletedCount ?? 0;
      showSnackbar(`Deleted ${deletedCount} email${deletedCount === 1 ? "" : "s"}`, "success");
    } catch (err) {
      console.error("Error deleting all emails:", err);
      showSnackbar("Failed to delete emails", "error");
    }
  };

  const handleClearFilters = () => {
    setSearchTerm("");
    setFilterRead("all");
    setSortBy("date-desc");
    setLabelDraft("");
    setLabelFilter("");
  };

  const toggleSelected = (id) => {
    setSelection((previous) => {
      const ids = previous?.address === emailId ? previous.ids : [];
      if (ids.includes(id)) return { address: emailId, ids: ids.filter((item) => item !== id) };
      return ids.length < MAX_EXPORT_SELECTION ? { address: emailId, ids: [...ids, id] } : previous;
    });
  };

  const handleExport = async (ids = []) => {
    setExporting(true);
    try {
      const path = inboxExportPath(emailId);
      const options = { responseType: "blob" };
      const { data, headers } = ids.length ? await api.post(path, { ids }, options) : await api.get(path, options);
      downloadBlob(data, `${emailId}.mbox`);
      const exported = Number(headers["x-exported-messages"]);
      const skipped = Number(headers["x-skipped-messages"]);
      if (skipped > 0) {
        showSnackbar(
          `Exported ${exported}. Skipped ${skipped} because raw source was unavailable or adding the message would exceed 10 MiB.`,
          "info"
        );
      }
    } catch (error) {
      const status = error.response?.status;
      if (status === 404) showSnackbar(ids.length ? "The selection contains unavailable messages or has no raw source." : "No raw messages are available among the latest 25 emails.", "info");
      else if (status === 413) showSnackbar("Available messages exceed the 10 MiB export limit.", "info");
      else showSnackbar("Could not export inbox. Try again shortly.", "error");
    } finally {
      setExporting(false);
    }
  };

  const handlePageChange = (value) => {
    setPage(value);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const hasActiveQuery = Boolean(debouncedSearch || labelFilter) || filterRead !== "all";

  return (
    <div className="pt-2">
      {/* Inbox header */}
      <div className="flex flex-wrap items-center gap-1">
        <h1 className="min-w-0 break-all font-display text-2xl font-bold leading-tight text-ink sm:text-3xl">
          <bdi dir="ltr">{emailId}</bdi>
        </h1>
        {!demo && <div className="flex flex-wrap items-center gap-0.5">
          <IconButton label={t("Copy address")} size="sm" onClick={handleCopyAddress}>
            <Copy />
          </IconButton>
          <ShareButton label={t("Share address")} size="sm" data={{ text: emailId }} />
          <IconButton label={t("Show QR code")} size="sm" onClick={() => setOpenQrDialog(true)}>
            <QrCode />
          </IconButton>
          {canRead && <PushButton emailId={emailId} />}
          <RecentInboxesMenu current={emailId} />
          {canManage && <IconButton label={t("Webhook settings")} size="sm" onClick={() => setOpenWebhookDialog(true)}>
            <Webhook />
          </IconButton>}
          {canManage && <IconButton label={t("Open watch view")} size="sm" onClick={() => navigate(watchPath(emailId))}>
            <Watch />
          </IconButton>}
          {canManage && <InboxAccessButton key={emailId} emailId={emailId} />}
          {role === "owner" && <PrivateMailboxAccess key={emailId} address={emailId} />}
          <IconButton
            label={t(exporting ? "Exporting inbox" : "Export inbox as mbox")}
            title={t("Export latest 25 emails as mbox (up to 10 MiB)")}
            size="sm"
            disabled={exporting || !canRead}
            onClick={() => void handleExport()}
          >
            <Download />
          </IconButton>
          {canManage && <IconButton label={t("Delete all emails")} size="sm" tone="danger" disabled={totalCount === 0} onClick={() => setOpenDeleteAllModal(true)}>
            <Trash2 />
          </IconButton>}
        </div>}
      </div>

      <EmailListControls
        inboxAddress={emailId}
        onApplyView={(view) => {
          setLabelDraft("");
          setLabelFilter("");
          applyView(view);
        }}
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        filterRead={filterRead}
        onFilterChange={setFilterRead}
        sortBy={sortBy}
        onSortChange={setSortBy}
        onClear={handleClearFilters}
        resultSummary={loading ? t("Loading emails…") : t("Showing {count} of {total} emails (Page {page} of {pages})", {
          count: emailData.length, total: totalCount, page, pages: totalPages,
        })}
      >
        <form className="mt-2 flex max-w-sm items-center gap-2" onSubmit={(event) => {
          event.preventDefault();
          setLabelFilter(labelDraft.trim());
        }}>
          <Input type="search" aria-label={t("Filter by label")} placeholder={t("Filter by label…")} maxLength={40} value={labelDraft} onChange={(event) => setLabelDraft(event.target.value)} className="min-w-0 flex-1" />
          <Button type="submit" aria-label={t("Apply label filter")}>{t("Apply")}</Button>
        </form>
      </EmailListControls>

      {!demo && canRead && selectedIds.length > 0 && (
        <div className="my-3 flex flex-wrap items-center gap-2" role="group" aria-label="Selected messages">
          <span className="text-sm text-muted" role="status">{selectedIds.length} of {MAX_EXPORT_SELECTION} selected</span>
          <Button size="sm" variant="outline" disabled={exporting} onClick={() => void handleExport(selectedIds)}>Export selected as mbox</Button>
          <Button size="sm" disabled={exporting} onClick={() => setSelection(null)}>Clear selection</Button>
        </div>
      )}

      {error && !loading ? (
        <div className="glass mt-6 rounded-2xl p-8 text-center">
          <p className="text-sm text-danger">{t(error)}</p>
        </div>
      ) : emailData.length > 0 && !loading ? (
        <ul aria-label={t("Inbox messages")} className="glass rounded-xl">
          {emailData.map((email) => (
            <SingleEmailItem
              key={email._id}
              email={email}
              href={`${inboxPath(emailId)}/${email._id}`}
              linkProps={linkProps}
              onDelete={!demo && canManage ? () => confirmDeleteEmail(email) : undefined}
              selection={!demo && canRead ? {
                checked: selectedIds.includes(email._id),
                disabled: exporting || (selectedIds.length >= MAX_EXPORT_SELECTION && !selectedIds.includes(email._id)),
                onChange: () => toggleSelected(email._id),
              } : undefined}
            />
          ))}
        </ul>
      ) : (
        <NoEmailDisplay loading={loading} waiting={!hasActiveQuery} demo={demo} />
      )}

      {!loading && !error && <Pagination page={page} totalPages={totalPages} onChange={handlePageChange} className="mb-6 mt-8" />}

      <ConfirmModal
        open={openModal}
        setOpen={setOpenModal}
        title={t("Delete Email")}
        body={t("Are you sure you want to delete this email?")}
        confirmText={t("Delete")}
        cancelText={t("Cancel")}
        onConfirm={() => {
          handleDeleteEmail(emailToDelete);
          setOpenModal(false);
        }}
        onCancel={() => setOpenModal(false)}
      />

      <ConfirmModal
        open={openDeleteAllModal}
        setOpen={setOpenDeleteAllModal}
        title={t("Delete All Emails")}
        body={t("Are you sure you want to delete all {count} emails in this inbox? This cannot be undone.", { count: totalCount })}
        confirmText={t("Delete All")}
        cancelText={t("Cancel")}
        onConfirm={() => {
          handleDeleteAll();
          setOpenDeleteAllModal(false);
        }}
        onCancel={() => setOpenDeleteAllModal(false)}
      />

      {!demo && <>
        <QrCodeDialog open={openQrDialog} onClose={() => setOpenQrDialog(false)} value={emailId} />
        <WebhookDialog open={openWebhookDialog} onClose={() => setOpenWebhookDialog(false)} emailId={emailId} />
      </>}
    </div>
  );
};

export default EmailList;
