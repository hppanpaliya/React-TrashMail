import { useEffect, useRef, useState } from "react";
import SingleEmailItem from "../../common/SingleEmailItem";
import ConfirmModal from "../../common/ConfirmModal";
import NoEmailDisplay from "../../common/NoEmailDisplay";
import EmailListControls from "../../common/EmailListControls";
import Pagination from "../../ui/Pagination";
import { useAuth } from "../../../context/AuthContext";
import { useSnackbar } from "../../../context/SnackbarContext";
import api, { isCanceled } from "../../../api";
import { openSSE } from "../../../sse";
import useMailListState from "../../../hooks/useMailListState";
import useUnreadTitle from "../../../hooks/useUnreadTitle";
import { inboxPath } from "../../../utils/routes";

const ITEMS_PER_PAGE = 50;
const inboxAddress = (email) => email?.emailId || email?.to?.value?.[0]?.address;

const AllEmailList = () => {
  const [emailData, setEmailData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [emailToDelete, setEmailToDelete] = useState(null);
  const [openModal, setOpenModal] = useState(false);
  const { token, demo } = useAuth();
  const showSnackbar = useSnackbar();

  const { searchTerm, setSearchTerm, debouncedSearch, filterRead, setFilterRead, sortBy, setSortBy, page, setPage, applyView, linkProps } =
    useMailListState(loading, "/all");
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  // Refs so the long-lived SSE connection can read current state without re-connecting.
  const queryRef = useRef({ page: 1, search: "", filter: "all", sort: "date-desc" });
  const emailIdsRef = useRef(new Set());

  useEffect(() => {
    queryRef.current = { page, search: debouncedSearch, filter: filterRead, sort: sortBy };
  }, [page, debouncedSearch, filterRead, sortBy]);

  useEffect(() => {
    emailIdsRef.current = new Set(emailData.map((email) => email._id));
  }, [emailData]);

  const unreadCount = emailData.filter((email) => !email.readStatus).length;
  useUnreadTitle(unreadCount, demo ? "React Trash Mail demo" : undefined);

  // Query signature: a query change while on page > 1 resets the page first
  // and skips the fetch for the stale page, so exactly one request fires.
  const querySig = `${debouncedSearch}|${filterRead}|${sortBy}`;
  const lastSigRef = useRef(querySig);

  // Fetching: keyed on page + query state, with cancellation.
  useEffect(() => {
    if (!token) return undefined;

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
        const response = await api.get(`/api/all-emails`, {
          params: {
            page,
            limit: ITEMS_PER_PAGE,
            search: debouncedSearch || undefined,
            filter: filterRead,
            sortBy: sortField,
            sortOrder,
          },
          signal: controller.signal,
        });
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
        if (err.response && err.response.status === 404) {
          setEmailData([]);
          setTotalCount(0);
          setTotalPages(1);
        } else {
          console.error("Error fetching email data:", err);
          setEmailData([]);
          setError("Could not load emails. Please try again.");
        }
        setLoading(false);
      }
    };

    fetchEmails();

    return () => controller.abort();
  }, [token, page, debouncedSearch, filterRead, sortBy, querySig, setPage]);

  // SSE lifecycle: keyed on token only. Token travels in the x-auth-token
  // header (openSSE), never the URL.
  useEffect(() => {
    if (!token) return undefined;

    const close = openSSE("/api/sse-all", {
      onData: (newEmail) => {
        if (!newEmail._id || emailIdsRef.current.has(newEmail._id)) return;

        const { page: currentPage, search, filter, sort } = queryRef.current;
        // Only splice new mail into the default (unfiltered, newest-first) view.
        if (search || filter === "read") return;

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
  }, [token]);

  const confirmDeleteEmail = (email) => {
    setEmailToDelete(email);
    setOpenModal(true);
  };

  const handleDeleteEmail = async (email) => {
    const address = inboxAddress(email);
    if (!email || !address) return;
    try {
      await api.delete(`/api/email/${encodeURIComponent(address)}/${email._id}`);
      setEmailData((prev) => prev.filter((item) => item._id !== email._id));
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

  const handleClearFilters = () => {
    setSearchTerm("");
    setFilterRead("all");
    setSortBy("date-desc");
  };

  const handlePageChange = (value) => {
    setPage(value);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const hasActiveQuery = Boolean(debouncedSearch) || filterRead !== "all";

  return (
    <div className="pt-2">
      <h1 className="font-display text-2xl font-bold text-ink sm:text-3xl">All Mail</h1>

      <EmailListControls
        onApplyView={applyView}
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        filterRead={filterRead}
        onFilterChange={setFilterRead}
        sortBy={sortBy}
        onSortChange={setSortBy}
        onClear={handleClearFilters}
        resultSummary={loading ? "Loading emails…" : `Showing ${emailData.length} of ${totalCount} emails (Page ${page} of ${totalPages})`}
      />

      {error && !loading ? (
        <div className="glass mt-6 rounded-2xl p-8 text-center">
          <p className="text-sm text-danger">{error}</p>
        </div>
      ) : emailData.length > 0 && !loading ? (
        <ul aria-label="All messages" className="glass rounded-xl">
          {emailData.map((email) => {
            const address = inboxAddress(email);
            return (
              <SingleEmailItem
                key={email._id}
                email={email}
                href={address ? `${inboxPath(address)}/${email._id}` : undefined}
                linkProps={linkProps}
                recipient={address}
                onDelete={email.mailboxRole === "reader" ? undefined : () => confirmDeleteEmail(email)}
              />
            );
          })}
        </ul>
      ) : (
        <NoEmailDisplay loading={loading} waiting={!hasActiveQuery} demo={demo} />
      )}

      {!loading && !error && <Pagination page={page} totalPages={totalPages} onChange={handlePageChange} className="mb-6 mt-8" />}

      <ConfirmModal
        open={openModal}
        setOpen={setOpenModal}
        title="Delete Email"
        body="Are you sure you want to delete this email?"
        confirmText="Delete"
        cancelText="Cancel"
        onConfirm={() => {
          handleDeleteEmail(emailToDelete);
          setOpenModal(false);
        }}
        onCancel={() => setOpenModal(false)}
      />
    </div>
  );
};

export default AllEmailList;
