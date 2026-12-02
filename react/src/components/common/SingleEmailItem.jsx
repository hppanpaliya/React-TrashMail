import { useLocale } from "../../context/LocaleContext";
import { Link } from "react-router-dom";
import { Trash2 } from "lucide-react";
import IconButton from "../ui/IconButton";
import ExpiryChip from "./ExpiryChip";
import { formatRelativeTime, formatAbsoluteTime } from "../../utils/time";
import { cx } from "../../utils/cx";

const SingleEmailItem = ({ email, href, linkProps, recipient, onDelete, selection }) => {
  const { t } = useLocale();
  const unread = !email.readStatus;
  const sender = email.from?.text || t("Unknown sender");
  const subject = email.subject || t("(no subject)");
  const Row = href ? Link : "div";

  return (
    <li className="relative flex min-w-0 items-center gap-1 border-b border-hairline pe-2 last:border-b-0 sm:pe-3">
      {unread && <span aria-hidden="true" className="absolute inset-y-2 start-0 w-[3px] rounded-e bg-accent" />}
      {selection && (
        <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg">
          <input type="checkbox" aria-label={`Select ${subject}`} checked={selection.checked} onChange={selection.onChange}
            disabled={selection.disabled} className="size-4 cursor-pointer focus-ring" />
        </label>
      )}
      <Row
        {...(href ? { to: href, ...linkProps } : {})}
        className={cx(
          "grid min-h-14 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 rounded-lg px-3 py-2.5 text-sm sm:px-4",
          "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_auto] lg:gap-x-4",
          href && "transition-colors hover:bg-raised focus-ring"
        )}
      >
        <span className={cx("flex min-w-0 items-center gap-2", unread ? "font-semibold text-ink" : "text-muted")}>
          <span className={cx("h-2 w-2 shrink-0 rounded-full", unread && "bg-accent")} aria-hidden="true" />
          {unread && <span className="sr-only">{t("Unread")}</span>}
          <span className="truncate" title={sender}><bdi>{sender}</bdi></span>
        </span>
        <span className="col-span-2 col-start-1 row-start-2 min-w-0 ps-4 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:ps-0">
          <span className={cx("block truncate text-ink", unread && "font-semibold")} title={subject}><bdi>{subject}</bdi></span>
          {recipient && <span className="block truncate text-xs text-muted" title={recipient}>{t("to {recipient}", { recipient })}</span>}
        </span>
        <span className="col-start-2 row-start-1 flex shrink-0 flex-col items-end justify-end gap-0.5 text-xs text-muted lg:col-start-3 lg:flex-row lg:items-center lg:gap-2">
          <time dateTime={email.date || undefined} title={formatAbsoluteTime(email.date)} className="tabular-nums">
            {formatRelativeTime(email.date)}
          </time>
          <ExpiryChip date={email.date} className="whitespace-nowrap px-1.5 py-0.5 text-[10px] max-sm:[&>svg]:hidden" />
        </span>
      </Row>
      {onDelete && <IconButton
        label={t("Delete {subject}", { subject })}
        size="md"
        tone="danger"
        className="h-11 w-11 sm:h-9 sm:w-9"
        onClick={onDelete}
        disabled={!href}
      >
        <Trash2 />
      </IconButton>}
    </li>
  );
};

export default SingleEmailItem;
