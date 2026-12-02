import { useEffect } from "react";

const BASE_TITLE = "React Trash Mail";

// Reflect an unread count in the document title while mounted,
// restoring the base title on unmount.
const useUnreadTitle = (unreadCount, baseTitle = BASE_TITLE) => {
  useEffect(() => {
    document.title = unreadCount > 0 ? `(${unreadCount}) ${baseTitle}` : baseTitle;
    return () => {
      document.title = baseTitle;
    };
  }, [unreadCount, baseTitle]);
};

export default useUnreadTitle;
