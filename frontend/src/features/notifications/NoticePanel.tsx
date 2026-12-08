/** The bell's panel: the list and its links. A separate chunk (components/NotificationBell loads it on first open). */
import { NoticeLinks, NotificationList } from './NotificationList';

export default function NoticePanel({ onLeave, unreadCount, compact }: { onLeave: () => void; unreadCount: number; compact?: boolean }) {
  return (
    <div className="space-y-2">
      <NotificationList compact={compact} onLeave={onLeave} unreadCount={unreadCount} />
      <NoticeLinks onLeave={onLeave} />
    </div>
  );
}
