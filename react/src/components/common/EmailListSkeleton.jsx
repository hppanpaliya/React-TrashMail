import Skeleton from "../ui/Skeleton";

const EmailListSkeleton = ({ count = 6 }) => (
  <div aria-busy="true" aria-label="Loading emails" className="glass overflow-hidden rounded-xl">
    {Array.from({ length: count }, (_, i) => (
      <div key={i} className="grid min-h-14 items-center gap-2 border-b border-hairline px-4 py-2.5 last:border-b-0 lg:grid-cols-[1fr_1.6fr_auto] lg:gap-4">
        <Skeleton className="h-4 w-2/5 lg:w-3/4" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="hidden h-4 w-20 lg:block" />
      </div>
    ))}
  </div>
);

export default EmailListSkeleton;
