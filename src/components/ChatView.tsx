import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, MessageSquare, Send, Trash2, Users, X } from 'lucide-react';
import { apiRequest, formatVnDateTime, uploadImageFile } from '../lib/api';
import type { AuthUser, ChatMessage, ChatRoom } from '../types/app';
import { UserNameDisplay } from './ui/VerifiedAdminBadge';

interface ChatViewProps {
  user: AuthUser;
  incomingMessage: ChatMessage | null;
  deletedMessageId: number | null;
  onRoomsRead: () => void;
}

export function ChatView({
  user,
  incomingMessage,
  deletedMessageId,
  onRoomsRead,
}: ChatViewProps) {
  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [colleagues, setColleagues] = useState<AuthUser[]>([]);
  const [activeRoomId, setActiveRoomId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [uploadingImg, setUploadingImg] = useState(false);
  const [zoomImg, setZoomImg] = useState<string | null>(null);

  const fileRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  async function loadRooms() {
    const [rRes, uRes] = await Promise.all([
      apiRequest<{ rooms: ChatRoom[] }>('/api/chat/rooms'),
      apiRequest<{ users: AuthUser[] }>('/api/users'),
    ]);
    setRooms(rRes.rooms);
    setColleagues(uRes.users.filter((u) => u.id !== user.id));
    if (rRes.rooms.length > 0) {
      setActiveRoomId((prev) =>
        prev && rRes.rooms.some((r) => r.id === prev) ? prev : rRes.rooms[0].id
      );
    }
  }

  useEffect(() => {
    void loadRooms();
  }, [user.id]);

  useEffect(() => {
    if (!activeRoomId) return;
    let active = true;
    apiRequest<{ messages: ChatMessage[] }>(`/api/chat/rooms/${activeRoomId}/messages`).then(
      (res) => {
        if (!active) return;
        setMessages(res.messages);
        setRooms((prev) =>
          prev.map((r) => (r.id === activeRoomId ? { ...r, unreadCount: 0 } : r))
        );
        onRoomsRead();
      }
    );
    return () => {
      active = false;
    };
  }, [activeRoomId]);

  // Handle real-time incoming WebSocket message (idempotent deduplication)
  useEffect(() => {
    if (!incomingMessage) return;
    if (incomingMessage.roomId === activeRoomId) {
      setMessages((prev) =>
        prev.some((m) => m.id === incomingMessage.id) ? prev : [...prev, incomingMessage]
      );
      void apiRequest(`/api/chat/rooms/${activeRoomId}/read`, { method: 'POST' }).then(() => {
        onRoomsRead();
      });
    } else {
      void loadRooms();
    }
    setRooms((prev) =>
      prev.map((r) =>
        r.id === incomingMessage.roomId
          ? {
              ...r,
              lastMessage: incomingMessage.content || '[Hình ảnh]',
              lastMessageAt: incomingMessage.createdAt,
              unreadCount:
                incomingMessage.roomId === activeRoomId ? 0 : r.unreadCount + 1,
            }
          : r
      )
    );
  }, [incomingMessage]);

  useEffect(() => {
    if (!deletedMessageId) return;
    setMessages((prev) => prev.filter((m) => m.id !== deletedMessageId));
  }, [deletedMessageId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function startDirectChat(targetUserId: number) {
    const res = await apiRequest<{ roomId: number }>('/api/chat/direct', {
      method: 'POST',
      body: JSON.stringify({ targetUserId }),
    });
    await loadRooms();
    setActiveRoomId(res.roomId);
  }

  async function handleUploadChatImage(file: File | undefined) {
    if (!file) return;
    setUploadingImg(true);
    try {
      const res = await uploadImageFile(file, 'chat');
      setPendingImage(res.url);
    } finally {
      setUploadingImg(false);
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRoomId || (!text.trim() && !pendingImage)) return;
    setSending(true);
    try {
      const res = await apiRequest<{ message: ChatMessage }>(
        `/api/chat/rooms/${activeRoomId}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({
            content: text.trim(),
            imageUrl: pendingImage,
          }),
        }
      );
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
      );
      setText('');
      setPendingImage(null);
    } finally {
      setSending(false);
    }
  }

  async function handleDeleteMessage(msgId: number) {
    await apiRequest(`/api/chat/messages/${msgId}`, { method: 'DELETE' });
    setMessages((prev) => prev.filter((m) => m.id !== msgId));
  }

  const activeRoom = rooms.find((r) => r.id === activeRoomId) || null;

  return (
    <div className="h-[calc(100vh-8.5rem)] min-h-[520px] rounded-2xl bg-[#151B2B] border border-white/[0.08] overflow-hidden grid grid-cols-1 md:grid-cols-12">
      {/* Left Sidebar: Rooms & Direct Contacts */}
      <div className="md:col-span-4 lg:col-span-3 border-b md:border-b-0 md:border-r border-white/[0.08] flex flex-col bg-[#0B0F19]/40 overflow-hidden">
        <div className="p-4 border-b border-white/[0.06]">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-[#8B5CF6]" />
            <span>Chat nội bộ</span>
          </h2>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          <div>
            <p className="px-2 text-[11px] font-semibold text-slate-400 mb-1.5">
              Phòng &amp; Hội thoại
            </p>
            <div className="space-y-1">
              {rooms.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setActiveRoomId(r.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-2 transition-colors ${
                    r.id === activeRoomId
                      ? 'bg-[#8B5CF6]/20 border border-[#8B5CF6]/40 text-white'
                      : 'hover:bg-white/[0.04] text-slate-300 border border-transparent'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate flex items-center gap-1">
                      {r.type === 'group' ? (
                        <span className="truncate"># {r.name}</span>
                      ) : (
                        <UserNameDisplay
                          name={r.name}
                          role={r.otherUserRole}
                          badgeClassName="w-3.5 h-3.5"
                        />
                      )}
                    </p>
                    {r.lastMessage && (
                      <p className="text-xs text-slate-400 truncate mt-0.5">{r.lastMessage}</p>
                    )}
                  </div>
                  {r.unreadCount > 0 && (
                    <span className="font-mono text-xs font-bold text-[#8B5CF6] shrink-0">
                      {r.unreadCount}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="px-2 text-[11px] font-semibold text-slate-400 mb-1.5 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" />
              <span>Nhắn riêng thành viên</span>
            </p>
            <div className="space-y-1">
              {colleagues.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => void startDirectChat(c.id)}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-white/[0.04] flex items-center gap-2.5 text-sm text-slate-300 transition-colors"
                >
                  <div className="w-7 h-7 rounded-lg bg-[#151B2B] border border-white/10 flex items-center justify-center text-xs font-bold text-[#3B82F6] shrink-0">
                    {c.displayName.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-xs text-slate-200">
                      <UserNameDisplay
                        name={c.displayName}
                        role={c.role}
                        badgeClassName="w-3.5 h-3.5"
                      />
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {c.role === 'admin' ? 'ADMIN' : 'Nhân viên'}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Right Chat Stream */}
      <div className="md:col-span-8 lg:col-span-9 flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between bg-[#151B2B]">
          <div>
            <h3 className="text-sm font-bold text-white">
              {activeRoom ? (
                activeRoom.type === 'direct' ? (
                  <UserNameDisplay
                    name={activeRoom.name}
                    role={activeRoom.otherUserRole}
                    badgeClassName="w-4 h-4"
                  />
                ) : (
                  activeRoom.name
                )
              ) : (
                'Chọn phòng chat'
              )}
            </h3>
            <p className="text-xs text-slate-400">
              {activeRoom?.type === 'group'
                ? 'Kênh trao đổi toàn công ty KIENPLUS7979'
                : 'Tin nhắn riêng tư bảo mật'}
            </p>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {messages.length === 0 ? (
            <div className="h-full flex items-center justify-center text-sm text-slate-500">
              Chưa có tin nhắn nào trong cuộc trò chuyện này.
            </div>
          ) : (
            messages.map((m) => {
              const isMe = m.senderId === user.id;
              return (
                <div
                  key={m.id}
                  className={`flex items-start gap-3 ${isMe ? 'flex-row-reverse' : ''}`}
                >
                  <div className="w-8 h-8 rounded-lg bg-[#0B0F19] border border-white/10 flex items-center justify-center text-xs font-bold text-[#8B5CF6] shrink-0 overflow-hidden">
                    {m.senderAvatar ? (
                      <img
                        src={m.senderAvatar}
                        alt={m.senderName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      m.senderName.slice(0, 1).toUpperCase()
                    )}
                  </div>

                  <div className={`max-w-[75%] space-y-1 ${isMe ? 'items-end flex flex-col' : ''}`}>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400 flex-wrap">
                      <UserNameDisplay
                        name={m.senderName}
                        role={m.senderRole}
                        className="font-semibold text-slate-200"
                        badgeClassName="w-3.5 h-3.5"
                      />
                      <span>·</span>
                      <span>{m.senderRole === 'admin' ? 'ADMIN' : 'Nhân viên'}</span>
                      <span>·</span>
                      <span>{formatVnDateTime(m.createdAt)}</span>
                      {user.role === 'admin' && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteMessage(m.id)}
                          className="text-slate-500 hover:text-red-400 ml-1"
                          title="Xóa tin nhắn"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    <div
                      className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                        isMe
                          ? 'bg-[#8B5CF6] text-white'
                          : 'bg-[#0B0F19] border border-white/[0.08] text-slate-100'
                      }`}
                    >
                      {m.content && <p className="whitespace-pre-wrap break-words">{m.content}</p>}
                      {m.imageUrl && (
                        <img
                          src={m.imageUrl}
                          alt="Ảnh chat"
                          referrerPolicy="no-referrer"
                          onClick={() => setZoomImg(m.imageUrl)}
                          className="mt-2 max-w-xs max-h-60 rounded-xl object-cover cursor-pointer border border-white/10"
                        />
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {/* Message Composer */}
        <form
          onSubmit={handleSend}
          className="p-3 sm:p-4 border-t border-white/[0.06] bg-[#0B0F19]/60 space-y-2"
        >
          {pendingImage && (
            <div className="relative inline-block">
              <img
                src={pendingImage}
                alt="Ảnh chuẩn bị gửi"
                referrerPolicy="no-referrer"
                className="h-20 rounded-lg border border-white/10 object-cover"
              />
              <button
                type="button"
                onClick={() => setPendingImage(null)}
                className="absolute -top-2 -right-2 p-1 rounded-full bg-red-600 text-white"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                void handleUploadChatImage(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={uploadingImg}
              onClick={() => fileRef.current?.click()}
              className="p-2.5 rounded-xl bg-[#151B2B] border border-white/10 text-slate-300 hover:text-white transition-colors shrink-0"
              title="Gửi hình ảnh"
            >
              <ImageIcon className="w-5 h-5" />
            </button>

            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Nhập tin nhắn nội bộ..."
              className="flex-1 px-4 py-2.5 rounded-xl bg-[#151B2B] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#8B5CF6]"
            />

            <button
              type="submit"
              disabled={sending || (!text.trim() && !pendingImage)}
              className="px-4 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50 shrink-0"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Gửi</span>
            </button>
          </div>
        </form>
      </div>

      {zoomImg && (
        <div
          onClick={() => setZoomImg(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85"
        >
          <img
            src={zoomImg}
            alt="Phóng to"
            referrerPolicy="no-referrer"
            className="max-w-full max-h-[85vh] rounded-xl object-contain"
          />
        </div>
      )}
    </div>
  );
}
