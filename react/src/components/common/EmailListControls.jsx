import { useLocale } from "../../context/LocaleContext";
import { Search, X } from "lucide-react";
import Input from "../ui/Input";
import Select from "../ui/Select";
import IconButton from "../ui/IconButton";
import SavedMailViews from "./SavedMailViews";
import { useAuth } from "../../context/AuthContext";

export const DEFAULT_SORT_OPTIONS = [
  { value: "date-desc", label: "Newest first" },
  { value: "date-asc", label: "Oldest first" },
  { value: "subject-asc", label: "Subject (A-Z)" },
  { value: "subject-desc", label: "Subject (Z-A)" },
  { value: "from-asc", label: "From (A-Z)" },
  { value: "from-desc", label: "From (Z-A)" },
];

const FILTER_OPTIONS = [
  { value: "all", label: "All emails" },
  { value: "read", label: "Read" },
  { value: "unread", label: "Unread" },
];

// Server-side search / filter / sort controls shared by the email list pages.
const EmailListControls = ({
  searchTerm = "",
  onSearchChange = () => {},
  filterRead = "all",
  onFilterChange = () => {},
  sortBy = "",
  onSortChange = () => {},
  onClear = () => {},
  sortOptions = DEFAULT_SORT_OPTIONS,
  resultSummary,
  inboxAddress,
  onApplyView,
  children,
}) => {
  const { t } = useLocale();
  const { user } = useAuth();
  const mailbox = inboxAddress ? ["inbox", inboxAddress.toLowerCase()] : ["all"];
  const storageKey = user?._id && onApplyView && `savedMailViews:${JSON.stringify([user._id, ...mailbox])}`;

  return (
    <div className="mb-4 mt-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          icon={Search}
          type="search"
          placeholder={t("Search emails…")}
          aria-label={t("Search emails")}
          data-search-input
          value={searchTerm}
          onChange={(event) => onSearchChange(event.target.value)}
          className="flex-1"
        />
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_auto] items-center gap-2 sm:flex">
          <Select
            aria-label={t("Filter")}
            value={filterRead}
            onChange={(event) => onFilterChange(event.target.value)}
            options={FILTER_OPTIONS.map((option) => ({ ...option, label: t(option.label) }))}
            className="min-w-0 sm:w-36"
          />
          <Select
            aria-label={t("Sort by")}
            value={sortBy}
            onChange={(event) => onSortChange(event.target.value)}
            options={sortOptions.map((option) => ({ ...option, label: t(option.label) }))}
            className="min-w-0 sm:w-40"
          />
          <IconButton label={t("Clear search and filters")} onClick={onClear} className="border border-hairline">
            <X />
          </IconButton>
        </div>
      </div>

      {children}

      {storageKey && (
        <SavedMailViews
          key={storageKey}
          storageKey={storageKey}
          currentView={{ searchTerm, filterRead, sortBy }}
          filterOptions={FILTER_OPTIONS}
          sortOptions={sortOptions}
          onApply={onApplyView}
        />
      )}

      {resultSummary && (
        <p aria-live="polite" className="mt-2 tabular-nums text-xs text-faint">
          {resultSummary}
        </p>
      )}
    </div>
  );
};

export default EmailListControls;
