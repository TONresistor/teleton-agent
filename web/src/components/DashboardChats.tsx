import { useEffect, useRef, useState } from 'react';
import { api, type ConversationChat } from '../lib/api';
import { timeAgo } from '../lib/utils';
import { useResource } from '../hooks/useResource';
import { DashboardDialog } from './DashboardDialog';
import { ChatAvatar } from './ChatAvatar';
import { EmptyState } from './EmptyState';
import { SkeletonRows } from './Skeleton';

interface Props {
  chats: ConversationChat[] | null;
  error: string | null;
  reload: () => Promise<void>;
  messageCount: number;
  selected: ConversationChat | null;
  onSelect: (chat: ConversationChat | null) => void;
}

function nameOf(chat: ConversationChat) {
  return chat.title || chat.username || chat.id;
}

function Thread({ chat, back }: { chat: ConversationChat; back: () => void }) {
  const { data, loading, error, reload } = useResource(
    () => api.getConversationMessages(chat.id).then(r => (r.data ?? []).slice().reverse()), [chat.id],
  );
  const bubbles = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (bubbles.current) bubbles.current.scrollTop = bubbles.current.scrollHeight;
  }, [data]);

  return (
    <div className="dash-thread" onKeyDown={e => { if (e.key === 'Escape') back(); }}>
      <div className="dash-line dash-thread-head">
        <button className="dash-round" autoFocus onClick={back} aria-label="Back to recent chats"><b className="dash-arrow left" /></button>
        <h2>{nameOf(chat)}</h2>
        <span>{chat.message_count} messages</span>
      </div>
      <div className="dash-bubbles" ref={bubbles}>
        {loading ? <SkeletonRows rows={3} /> : error ? (
          <EmptyState title={error} action={<button onClick={reload}>Retry</button>} />
        ) : !data?.length ? <EmptyState title="No messages" /> : (
          <>
            <span className="dash-bubble-time">{timeAgo(chat.last_message_at)}</span>
            {data.map(msg => (
              <div key={msg.id} className={'dash-bubble' + (msg.is_from_agent ? ' out' : '')}
                title={new Date(msg.timestamp * 1000).toLocaleString()}>
                {msg.text || '[' + (msg.media_type || 'media') + ']'}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

export function DashboardChats({ chats, error, reload, messageCount, selected, onSelect }: Props) {
  const [all, setAll] = useState(false);
  const row = (chat: ConversationChat) => (
    <button className="dash-chat" key={chat.id} onClick={() => { setAll(false); onSelect(chat); }}>
      <ChatAvatar chatId={chat.id} name={nameOf(chat)} />
      <span className="dash-chat-copy">
        <b>{nameOf(chat)}</b>
        <span>{chat.last_message || chat.type + ' · ' + chat.message_count + ' msgs'}</span>
      </span>
      <span className="dash-chat-time">{timeAgo(chat.last_message_at)}</span>
    </button>
  );

  return (
    <section className="dash-panel dash-recent">
      {selected ? <Thread key={selected.id} chat={selected} back={() => onSelect(null)} /> : (
        <>
          <div className="dash-line dash-recent-head">
            <h2>Recent chats</h2>
            <span className="dash-msgs">{messageCount.toLocaleString()} messages</span>
            {!!chats?.length && <button className="dash-link" onClick={() => setAll(true)}>View all <b className="dash-arrow" /></button>}
          </div>
          {error ? <EmptyState title={error} action={<button onClick={reload}>Retry</button>} />
            : !chats ? <SkeletonRows rows={4} />
            : !chats.length ? <EmptyState title="No conversations yet" description="Chat activity appears here once the agent starts talking." />
            : <div className="dash-chat-list">{chats.slice(0, 5).map(row)}</div>}
          {all && <DashboardDialog title="Chats" onClose={() => setAll(false)}>
            <div className="dash-chat-list">{chats?.map(row)}</div>
          </DashboardDialog>}
        </>
      )}
    </section>
  );
}
