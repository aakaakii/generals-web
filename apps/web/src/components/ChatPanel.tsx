import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ChatMessage } from '@generals/protocol';
import { Icon } from './Icon.js';
import { PlayerLabel } from './PlayerLabel.js';

interface ChatPanelProps {
  messages: ChatMessage[];
  currentPlayerId: number | null;
  onSend: (text: string) => void;
  compact?: boolean;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ChatPanel({ messages, currentPlayerId, onSend, compact = false }: ChatPanelProps) {
  const [text, setText] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const lastMessage = messages[messages.length - 1];

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, lastMessage]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    onSend(trimmed);
    setText('');
  };

  return (
    <div className={`chat-panel ${compact ? 'chat-panel-compact' : ''}`}>
      <div className="panel-heading">
        <div>
          <span className="eyebrow">通讯</span>
          <h3>战场聊天</h3>
        </div>
        <span className="live-dot" title="实时聊天" />
      </div>

      <div className="chat-list" ref={listRef}>
        {messages.length === 0 ? (
          <div className="chat-empty">
            <Icon name="chat" size={18} />
            <span>暂时没有消息...</span>
          </div>
        ) : (
          messages.map((message, index) => {
            const mine = message.fromId === currentPlayerId;
            return (
              <div key={`${message.ts}-${index}`} className={`chat-item ${mine ? 'mine' : ''}`}>
                <div className="chat-meta">
                  <PlayerLabel
                    username={message.nickname}
                    rating={message.rating ?? 0}
                    size="xs"
                    className="chat-name"
                  />
                  <span className="chat-time">{formatTime(message.ts)}</span>
                </div>
                <div className="chat-bubble">{message.text}</div>
              </div>
            );
          })
        )}
      </div>

      <form className="chat-form" onSubmit={submit}>
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="输入消息..."
          maxLength={200}
          aria-label="聊天消息"
        />
        <button type="submit" className="icon-button accent-button" aria-label="发送消息">
          <Icon name="arrow" size={18} />
        </button>
      </form>
    </div>
  );
}
