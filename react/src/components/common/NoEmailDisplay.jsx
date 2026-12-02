import { useLocale } from "../../context/LocaleContext";
import { MailboxIcon, SearchX } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import EmailListSkeleton from "./EmailListSkeleton";

// Empty / loading state for an email list. Shows skeleton cards while
// loading, and a live "waiting for emails" state (SSE keeps the inbox
// up to date) once the list is confirmed empty.
const NoEmailDisplay = ({ loading, waiting = true, demo = false }) => {
  const { t } = useLocale();
  const reduceMotion = useReducedMotion();

  if (loading) return <EmailListSkeleton />;

  const Icon = waiting ? MailboxIcon : SearchX;

  return (
    <div className="glass mt-6 rounded-2xl p-10 text-center">
      <motion.div
        animate={reduceMotion || !waiting || demo ? { opacity: 0.7 } : { opacity: [0.35, 0.9, 0.35] }}
        transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
        className="inline-flex"
      >
        <Icon aria-hidden="true" className="h-12 w-12 text-faint" strokeWidth={1.5} />
      </motion.div>
      <h2 className="mt-3 text-base font-semibold text-ink">{t(waiting ? "Your inbox is empty" : "No emails found")}</h2>
      <p className="mt-1 text-sm text-muted">
        {waiting
          ? t(demo ? "There are no sample messages in this inbox." : "Waiting for emails… new mail shows up here instantly.")
          : t("Try adjusting your search or filters.")}
      </p>
    </div>
  );
};

export default NoEmailDisplay;
