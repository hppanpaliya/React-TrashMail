import { useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import useDebouncedValue from "./useDebouncedValue";

const MAX_LIST_SNAPSHOTS = 30;

export default function useMailListState(loading, returnTo) {
  const { key } = useLocation();
  const { mailListHistory } = useAuth();
  const [restored] = useState(() => mailListHistory?.get(key));
  const [searchTerm, setSearchTerm] = useState(restored?.searchTerm ?? "");
  const debouncedSearch = useDebouncedValue(searchTerm);
  const [filterRead, setFilterRead] = useState(restored?.filterRead ?? "all");
  const [sortBy, setSortBy] = useState(restored?.sortBy ?? "date-desc");
  const [page, setPage] = useState(restored?.page ?? 1);
  const pendingScroll = useRef(restored?.scrollTop);

  useLayoutEffect(() => {
    if (loading || pendingScroll.current === undefined) return;
    window.scrollTo({ top: pendingScroll.current, behavior: "instant" });
    pendingScroll.current = undefined;
  }, [loading]);

  const linkProps = {
    state: { returnTo, mailListKey: key },
    onClick: () => {
      if (!mailListHistory) return;
      mailListHistory.delete(key);
      mailListHistory.set(key, {
        searchTerm,
        filterRead,
        sortBy,
        page: searchTerm === debouncedSearch ? page : 1,
        scrollTop: window.scrollY,
      });
      if (mailListHistory.size > MAX_LIST_SNAPSHOTS) {
        mailListHistory.delete(mailListHistory.keys().next().value);
      }
    },
  };

  return { searchTerm, setSearchTerm, debouncedSearch, filterRead, setFilterRead, sortBy, setSortBy, page, setPage, linkProps };
}
