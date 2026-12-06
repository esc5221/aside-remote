import { Children, createContext, forwardRef, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { HTMLAttributes, ReactNode, RefObject } from 'react';
import { Virtuoso } from 'react-virtuoso';
import type { VirtuosoHandle } from 'react-virtuoso';
import * as stylex from '@stylexjs/stylex';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import { sessionFileUrl } from './sessionFiles';
import type { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { Copy, Check, Code2, FileText, GitBranch, RotateCcw, CircleAlert } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import type { ChatMessage, UseChat } from './types';
import { tokens, radius } from './tokens.stylex';
import { CITATION_TITLE_PREFIX, formatCitations } from './citations';
import { ICON_STROKE, IconButton, styles as ui } from './ui';
import { VISUAL_MESSAGE_PREFIX, visualDocument, visualTheme } from './visual';
import { Activity } from './Activity';
import { useMessageMenu } from './useMessageMenu';
import { QueuedBubble } from './QueuedMessages';
import { Button } from './Button';
import { Dialog, DialogDescription } from './Dialog';

const markdownPlugins = [remarkGfm];
const highlightPlugins = [rehypeHighlight];
const attachmentPrompt = /^\[첨부 (?:이미지|파일)\]\n((?:- .*\n)+)위 (?:이미지|파일)[을를][^\n]*(?:\n\n?)?/;
const initialLocation = { index: 'LAST', align: 'end' } as const;
const PREVIEW_HEIGHT = 'clamp(240px, 62svh, 560px)';
const messageListComponents = { Footer: function ChatBottomSpace() { return <div aria-hidden="true" {...stylex.props(styles.bottomSpace)} />; }, Scroller: forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(function ChatScroller({ style, ...props }, ref) {
  return <div {...props} ref={ref} id="chatScroll" role="region" aria-label="Conversation" tabIndex={0} style={style} {...stylex.props(styles.scroller)} />;
}) };

export function messageText(message: ChatMessage) {
  return message.blocks.filter(block => block.type === 'text').map(block => block.text).join('\n');
}

function textContent(node: ReactNode): string {
  return Children.toArray(node).map(child => {
    if (typeof child === 'string' || typeof child === 'number') return String(child);
    if (typeof child === 'object' && 'props' in child) return textContent((child.props as { children?: ReactNode }).children);
    return '';
  }).join('');
}

function CopyButton({ text, notify }: { text: string; notify: (text: string, kind?: 'success' | 'error') => void }) {
  const [isCopied, setCopied] = useState(false);
  useEffect(() => { if (!isCopied) return; const timer = setTimeout(() => setCopied(false), 1800); return () => clearTimeout(timer); }, [isCopied]);
  return <IconButton label={isCopied ? 'Copied' : 'Copy'} onClick={async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); notify('Copied to clipboard', 'success'); }
    catch { notify('Could not copy. Select the text to copy it.', 'error'); }
  }}>{isCopied ? <Check size={18} strokeWidth={ICON_STROKE} /> : <Copy size={18} strokeWidth={ICON_STROKE} />}</IconButton>;
}

function CodeBlock({ children, notify, isIncomplete }: { children: ReactNode; notify: (text: string, kind?: 'success' | 'error') => void; isIncomplete: boolean }) {
  const code = textContent(children);
  const child = Children.toArray(children)[0];
  const language = typeof child === 'object' && 'props' in child ? (child.props as { className?: string }).className?.match(/language-(\S+)/)?.[1] : undefined;
  if (language === 'mermaid') return <Diagram source={code} notify={notify} />;
  if (language === 'visual' || language === 'html') return isIncomplete ? <div {...stylex.props(styles.code)}><div {...stylex.props(styles.codeHeader)}><span>Building visual…</span><CopyButton text={code} notify={notify} /></div><div role="status" {...stylex.props(styles.visual)} /></div> : <Visual source={code} notify={notify} />;
  return <div {...stylex.props(styles.code)}><div {...stylex.props(styles.codeHeader)}><span {...stylex.props(styles.codeLanguage)}>{language || 'text'}</span><CopyButton text={code} notify={notify} /></div><pre role="region" aria-label={(language || 'Text') + ' code'} tabIndex={0}>{children}</pre></div>;
}

function Visual({ source, notify }: { source: string; notify: (text: string, kind?: 'success' | 'error') => void }) {
  const id = useId();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [isSource, setSource] = useState(false);
  const srcDoc = useMemo(() => visualDocument(source, id), [source, id]);
  useEffect(() => {
    const sendTheme = () => frameRef.current?.contentWindow?.postMessage({ type: VISUAL_MESSAGE_PREFIX + 'theme', id, ...visualTheme() }, '*');
    const receive = (event: MessageEvent<unknown>) => {
      if (event.source !== frameRef.current?.contentWindow || typeof event.data !== 'object' || event.data === null) return;
      const data = event.data;
      if (Reflect.get(data, 'id') !== id) return;
      const type = Reflect.get(data, 'type');
      if (type === VISUAL_MESSAGE_PREFIX + 'ready') sendTheme();
    };
    window.addEventListener('message', receive);
    const observer = new MutationObserver(sendTheme);
    observer.observe(window.document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
    sendTheme();
    return () => { window.removeEventListener('message', receive); observer.disconnect(); };
  }, [id]);
  return <div {...stylex.props(styles.code)}><div {...stylex.props(styles.codeHeader)}><Button size="compact" aria-label={isSource ? 'Show visual preview' : 'Show visual source'} onClick={() => setSource(!isSource)}><Code2 size={16} aria-hidden="true" />{isSource ? 'Preview' : 'Source'}</Button><CopyButton text={source} notify={notify} /></div>
    <div hidden={isSource}><iframe ref={frameRef} title="HTML visual" sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={srcDoc} {...stylex.props(styles.visual)} /></div>
    {isSource && <pre role="region" aria-label="Visual source" tabIndex={0} {...stylex.props(styles.previewSource)}>{source}</pre>}
  </div>;
}

type Mermaid = { initialize: (options: Record<string, unknown>) => void; render: (id: string, source: string) => Promise<{ svg: string }> };
let mermaidPromise: Promise<Mermaid> | undefined;
function loadMermaid() {
  if (!mermaidPromise) mermaidPromise = new Promise<Mermaid>((resolve, reject) => {
    const script = document.createElement('script'); script.src = '/vendor/mermaid.min.js';
    script.onload = () => { const mermaid = (window as Window & { mermaid?: Mermaid }).mermaid; if (mermaid) { mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral', fontFamily: 'Wanted Sans Variable, Wanted Sans, sans-serif' }); resolve(mermaid); } else reject(new Error('Diagram unavailable')); };
    script.onerror = () => { script.remove(); mermaidPromise = undefined; reject(new Error('Diagram unavailable')); }; document.head.appendChild(script);
  });
  return mermaidPromise;
}
function Diagram({ source, notify }: { source: string; notify: (text: string, kind?: 'success' | 'error') => void }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [svg, setSvg] = useState(''); const [hasError, setError] = useState(false); const [isSource, setSource] = useState(false);
  useEffect(() => { let isActive = true; setError(false); setSvg('');
    void loadMermaid().then(async mermaid => { await document.fonts.ready; const result = await mermaid.render('diagram' + id, source); if (isActive) setSvg(result.svg); }).catch(() => { if (isActive) setError(true); });
    return () => { isActive = false; };
  }, [source, id]);
  return <div {...stylex.props(styles.code)}><div {...stylex.props(styles.codeHeader)}><Button size="compact" onClick={() => setSource(!isSource)}><Code2 size={16} />{isSource ? 'Diagram' : 'Source'}</Button><CopyButton text={source} notify={notify} /></div>
    {isSource || hasError ? <pre role="region" aria-label="Diagram source" tabIndex={0} {...stylex.props(styles.previewSource)}>{source}</pre> : svg ? <div role="region" aria-label="Diagram" tabIndex={0} {...stylex.props(styles.diagram)} dangerouslySetInnerHTML={{ __html: svg }} /> : <p role="status" {...stylex.props(ui.muted, styles.diagram)}>Loading diagram…</p>}
  </div>;
}

export function Messages({ chat, listRef, onAtBottomChange, notify, onZoom, onOpenSession, onComposeContext, onAskSidechat, agentIds }: {
  chat: UseChat; listRef: RefObject<VirtuosoHandle | null>; onAtBottomChange: (isAtBottom: boolean) => void; notify: (text: string, kind?: 'success' | 'error') => void; onZoom: (src: string) => void;
  onOpenSession: (sessionId: string) => void;
  onComposeContext: (context: { messageId: string; text: string }) => void;
  onAskSidechat: (context: { messageId: string; text: string }) => void;
  agentIds?: string[];
}) {
  const { messages, pendingPrompt, liveAssistant, isRunning } = chat;
  const [isNavigatingTurns, setNavigatingTurns] = useState(false);
  const [runStartedAt, setRunStartedAt] = useState<number>();
  const [now, setNow] = useState(() => Date.now());
  const [expandedUser, setExpandedUser] = useState<Record<string, boolean>>({});
  useEffect(() => { setRunStartedAt(isRunning ? Date.now() : undefined); }, [isRunning, chat.sessionId]);
  useEffect(() => {
    if (!runStartedAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [runStartedAt]);
  const shouldReduceMotion = useReducedMotion();
  const sources = [...new Map(messages.flatMap(message => message.sources ?? []).map(source => [source.id, source])).values()];
  const messageById = new Map(messages.map(message => [String(message.seq), message]));
  const { handlers, menu, selectableId } = useMessageMenu(id => {
    if (liveAssistant?.streamId === id) return formatCitations({ text: liveAssistant.text, sources, isStreaming: !liveAssistant.done });
    const message = messageById.get(id);
    if (!message) return '';
    return message.role === 'user' ? messageText(message).replace(attachmentPrompt, '') : formatCitations({ text: messageText(message), sources });
  }, notify, { sessionId: chat.sessionId, request: chat.request, onOpenSession,
    onRefreshMessages: async () => { await chat.refreshMessages(); }, onComposeContext, onAskSidechat,
    onNavigateTurns: () => setNavigatingTurns(true) });
  const [editingId, setEditingId] = useState<string>();
  const [editText, setEditText] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  function changeExpanded(id: string, isOpen: boolean) { setExpanded(current => current[id] === isOpen ? current : { ...current, [id]: isOpen }); }
  const hasEditor = chat.queuedMessages.some(message => message.id === editingId);
  const queueCountRef = useRef(chat.queuedMessages.length);
  const isFollowingRef = useRef(true);
  const scrollFrameRef = useRef(0);
  const containerRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(followLatest);
    observer.observe(container);
    return () => { observer.disconnect(); cancelAnimationFrame(scrollFrameRef.current); };
  }, [listRef]);
  const [isFontReady, setFontReady] = useState(false);
  useEffect(() => {
    let isActive = true;
    void Promise.all([document.fonts.load('16px "Wanted Sans Variable"'), document.fonts.load('16px "D2Coding"')]).then(() => document.fonts.ready, () => undefined).then(() => { if (isActive) setFontReady(true); });
    return () => { isActive = false; };
  }, []);
  useLayoutEffect(() => {
    if (pendingPrompt !== undefined || chat.queuedMessages.length > queueCountRef.current) { isFollowingRef.current = true; listRef.current?.scrollToIndex(initialLocation); }
    queueCountRef.current = chat.queuedMessages.length;
  }, [pendingPrompt, chat.queuedMessages.length, listRef]);
  const results = new Map(messages.flatMap(message => message.role === 'toolResult' && message.toolCallId ? [[message.toolCallId, message] as const] : []));
  const callIds = new Set(messages.flatMap(message => message.blocks.flatMap(block => block.type === 'toolCall' && block.id ? [block.id] : [])));
  const groups: ({ kind: 'message'; message: ChatMessage } | { kind: 'activity'; messages: ChatMessage[] } | { kind: 'day'; label: string } | { kind: 'error'; message: string } | { kind: 'pending' | 'live' | 'working' | 'paused' } | { kind: 'queue'; index: number })[] = [];
  // 회상된 기억 같은 system 알림은 혼자 Activity 줄을 만들지 않고, 같은 턴의 도구 활동 끝에 붙는다.
  let heldNotices: ChatMessage[] = [];
  let lastDay = '';
  const flushNotices = () => { if (heldNotices.length) { groups.push({ kind: 'activity', messages: heldNotices }); heldNotices = []; } };
  messages.forEach(message => {
    if (message.role === 'user') {
      const day = dayLabel(message.ts);
      if (day && lastDay && day !== lastDay) groups.push({ kind: 'day', label: day });
      if (day) lastDay = day;
      groups.push({ kind: 'message', message }); return;
    }
    if (message.role === 'toolResult' && message.toolCallId && callIds.has(message.toolCallId)) return;
    const textBlocks = message.blocks.filter(block => block.type === 'text' || block.type === 'image');
    const activities = message.role === 'toolResult' || message.role === 'system' ? message.blocks : message.blocks.filter(block => block.type !== 'text' && block.type !== 'image');
    if (activities.length) {
      const activity = { ...message, blocks: activities };
      const previous = groups.at(-1);
      if (message.role === 'system') { if (previous?.kind === 'activity') previous.messages.push(activity); else heldNotices.push(activity); }
      else if (previous?.kind === 'activity') { previous.messages.push(activity, ...heldNotices); heldNotices = []; }
      else { groups.push({ kind: 'activity', messages: [activity, ...heldNotices] }); heldNotices = []; }
    }
    if (textBlocks.length && message.role !== 'toolResult' && message.role !== 'system') { flushNotices(); groups.push({ kind: 'message', message: { ...message, blocks: textBlocks } }); }
  });
  flushNotices();
  const lastAssistantSeq = [...groups].reverse().find(group => group.kind === 'message')?.kind === 'message' ? ([...groups].reverse().find(group => group.kind === 'message') as { message: ChatMessage }).message : undefined;
  const lastUserMessage = [...messages].reverse().find(message => message.role === 'user');
  if (chat.runError && !isRunning && pendingPrompt === undefined) groups.push({ kind: 'error', message: chat.runError });
  if (pendingPrompt !== undefined) groups.push({ kind: 'pending' });
  if (liveAssistant?.text) groups.push({ kind: 'live' });
  else if (isRunning) groups.push({ kind: 'working' });
  chat.queuedMessages.forEach((_, index) => groups.push({ kind: 'queue', index }));
  if (chat.isQueuePaused) groups.push({ kind: 'paused' });
  return <div ref={containerRef} id="messages" {...stylex.props(styles.messages)} {...handlers} onClickCapture={event => { if (event.target instanceof Element && event.target.closest('summary')) isFollowingRef.current = false; }} onPointerDownCapture={event => { if (event.target instanceof Element && event.target.id === 'chatScroll') isFollowingRef.current = false; }} onWheelCapture={() => { isFollowingRef.current = false; }} onTouchMoveCapture={() => { isFollowingRef.current = false; }} onKeyDownCapture={event => { if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) isFollowingRef.current = false; }}><Virtuoso ref={listRef} data={groups} components={messageListComponents} initialTopMostItemIndex={initialLocation} initialItemCount={8} defaultItemHeight={96} increaseViewportBy={240} atBottomThreshold={2} atBottomStateChange={isAtBottom => { if (isAtBottom) isFollowingRef.current = true; onAtBottomChange(isAtBottom); }} followOutput={false} totalListHeightChanged={followLatest} style={{ height: '100%', visibility: isFontReady ? 'visible' : 'hidden' }} computeItemKey={(_, group) => group.kind === 'day' ? 'day-' + group.label : group.kind === 'message' ? group.message.responseId ?? 'message-' + group.message.seq : group.kind === 'activity' ? 'activity-' + group.messages[0].seq : group.kind === 'queue' ? chat.queuedMessages[group.index].id : group.kind === 'live' ? liveAssistant?.responseId ?? liveAssistant?.streamId ?? 'live' : group.kind} itemContent={(index, group) => <div {...stylex.props(styles.row, group.kind === 'activity' && styles.activityRow, group.kind === 'message' && group.message.role === 'assistant' && styles.assistantRow, index === 0 && styles.firstRow)}>{renderGroup(group)}</div>} />{menu}{isNavigatingTurns && <Dialog title="Jump to turn" onClose={() => setNavigatingTurns(false)}><div {...stylex.props(styles.turnList)}>{groups.flatMap((group, index) => group.kind === 'message' && group.message.role === 'user' ? [<button key={group.message.seq} type="button" {...stylex.props(styles.turnButton)} onClick={() => { isFollowingRef.current = false; setNavigatingTurns(false); requestAnimationFrame(() => listRef.current?.scrollToIndex({ index, align: 'start' })); }}>{messageText(group.message).replace(attachmentPrompt, '') || 'Attachment'}</button>] : [])}</div>{!messages.some(message => message.role === 'user') && <DialogDescription>No turns in this conversation.</DialogDescription>}</Dialog>}</div>;

  async function retryFrom(message: ChatMessage) {
    if (!chat.sessionId) return;
    const prompt = messageText(message).trim();
    if (!prompt) return;
    try {
      await chat.request('/api/native/sessions/' + encodeURIComponent(chat.sessionId) + '/command', { method: 'POST', body: JSON.stringify({ command: 'edit-user-message', seq: message.seq, content: prompt }) });
      isFollowingRef.current = true;
      await chat.refreshMessages(); void chat.refreshSessions();
    } catch { notify('Could not retry the response.', 'error'); }
  }

  async function branchFrom(message: ChatMessage) {
    if (!chat.sessionId) return;
    try {
      const response = await chat.request('/api/native/sessions/' + encodeURIComponent(chat.sessionId) + '/command', { method: 'POST', body: JSON.stringify({ command: 'branch', seq: message.seq }) });
      const value: unknown = await response.json();
      const id = readBranchId(value);
      if (!id) throw new Error();
      notify('Conversation branched.', 'success'); onOpenSession(id);
    } catch { notify('Could not branch the conversation.', 'error'); }
  }

  function followLatest() {
    cancelAnimationFrame(scrollFrameRef.current);
    scrollFrameRef.current = requestAnimationFrame(() => {
      const scroller = containerRef.current?.querySelector<HTMLElement>('#chatScroll');
      if (isFollowingRef.current && scroller) listRef.current?.scrollTo({ top: scroller.scrollHeight - scroller.clientHeight, behavior: 'instant' });
    });
  }

  function renderGroup(group: typeof groups[number]) {
    if (group.kind === 'activity') return <Activity messages={group.messages} results={results} onZoom={onZoom} expanded={expanded} onExpandedChange={changeExpanded} onOpenSession={onOpenSession} agentIds={agentIds} />;
    if (group.kind === 'pending') return <article aria-label="Sending message" {...stylex.props(styles.message, styles.user)}>{chat.pendingAttachments.map(attachment => attachment.mime.startsWith('image/') ? <img key={attachment.id} src={attachment.url} alt={attachment.name} {...stylex.props(styles.image)} /> : <a key={attachment.id} href={attachment.url} target="_blank" rel="noopener noreferrer" {...stylex.props(styles.fileAttachment)}><FileText size={20} strokeWidth={ICON_STROKE} aria-hidden="true" /><span>{attachment.name}</span></a>)}<div {...stylex.props(styles.userText)}>{pendingPrompt}</div></article>;
    if (group.kind === 'live' && liveAssistant) return <article data-message-id={liveAssistant.streamId} data-message-role="assistant" data-selectable={selectableId === liveAssistant.streamId} tabIndex={0} aria-haspopup="menu" aria-keyshortcuts="Shift+F10" aria-label="Response" aria-busy={!liveAssistant.done} data-streaming={!liveAssistant.done} {...stylex.props(styles.message)}><ResponseMarkdown sessionId={chat.sessionId} text={formatCitations({ text: liveAssistant.text, sources, isStreaming: !liveAssistant.done })} isStreaming={!liveAssistant.done} notify={notify} onZoom={onZoom} /></article>;
    if (group.kind === 'working') { const seconds = runStartedAt ? Math.max(0, Math.floor((now - runStartedAt) / 1000)) : 0; return <div role="status" aria-label="Working" {...stylex.props(styles.working)}><motion.span {...stylex.props(styles.pulse)} animate={{ opacity: shouldReduceMotion ? 1 : [.4, 1, .4] }} transition={{ duration: 1.2, repeat: shouldReduceMotion ? 0 : Infinity }} />Working…{seconds >= 1 && <span {...stylex.props(styles.elapsed)} aria-hidden="true">{formatElapsed(seconds)}</span>}</div>; }
    if (group.kind === 'day') return <div role="separator" aria-label={group.label} {...stylex.props(styles.day)}><span {...stylex.props(styles.dayLabel)}>{group.label}</span></div>;
    if (group.kind === 'error') return <div role="alert" {...stylex.props(styles.errorCard)}><CircleAlert size={18} strokeWidth={ICON_STROKE} aria-hidden="true" {...stylex.props(styles.errorIcon)} /><div {...stylex.props(styles.errorCopy)}><strong {...stylex.props(styles.errorTitle)}>The response ended with an error</strong><span>{group.message}</span></div>{lastUserMessage && <Button size="compact" onClick={() => { chat.clearRunError(); void retryFrom(lastUserMessage); }}>Try again</Button>}</div>;
    if (group.kind === 'queue') {
      const message = chat.queuedMessages[group.index];
      return <QueuedBubble message={message} index={group.index} chat={chat} isEditing={editingId === message.id} isAnotherEditing={hasEditor && editingId !== message.id} editText={editText} onEditTextChange={setEditText} onEditingChange={(isEditing, text) => { if (isEditing) setEditText(text ?? message.prompt); setEditingId(isEditing ? message.id : undefined); }} />;
    }
    if (group.kind === 'paused') return <div role="status" {...stylex.props(styles.working)}>Queue paused<Button disabled={chat.isUpdatingQueue} onClick={() => { void chat.resumeQueue(); }}>Resume</Button></div>;
    if (group.kind !== 'message') return;
    const message = group.message;
    const raw = messageText(message);
    const attachmentMatch = raw.match(attachmentPrompt);
    const text = message.role === 'user' ? attachmentMatch ? raw.slice(attachmentMatch[0].length) : raw : formatCitations({ text: raw, sources });
    const attachments = attachmentMatch ? attachmentMatch[1].trim().split('\n').flatMap(line => { const match = line.match(/^- (.*) → (.+\/([^/]+))$/); return match ? [{ name: match[1], src: '/api/upload/' + encodeURIComponent(match[3]) }] : []; }) : [];
    return <article key={message.seq} data-message-id={message.seq} data-message-role={message.role} data-turn-index={groups.indexOf(group)} data-selectable={selectableId === String(message.seq)} tabIndex={text ? 0 : undefined} aria-haspopup={text ? 'menu' : undefined} aria-keyshortcuts={text ? 'Shift+F10' : undefined} aria-label={message.role === 'user' ? 'Your message' : 'Response'} {...stylex.props(styles.message, message.role === 'user' && styles.user)}>
      {attachments.map(attachment => /\.(?:png|jpe?g|gif|webp|avif)$/i.test(attachment.src) ? <button key={attachment.src} {...stylex.props(styles.imageButton)} onClick={() => onZoom(attachment.src)}><img src={attachment.src} alt={attachment.name} {...stylex.props(styles.image)} /></button> : <a key={attachment.src} href={attachment.src} target="_blank" rel="noopener noreferrer" {...stylex.props(styles.fileAttachment)}><FileText size={20} strokeWidth={ICON_STROKE} aria-hidden="true" /><span>{attachment.name}</span></a>)}
      {message.role === 'user' ? <UserText text={text} isExpanded={expandedUser[String(message.seq)] ?? false} onExpand={() => setExpandedUser(current => ({ ...current, [String(message.seq)]: true }))} /> : <ResponseMarkdown sessionId={chat.sessionId} text={text} notify={notify} onZoom={onZoom} />}
      {message.blocks.filter(block => block.type === 'image').map((block, index) => block.type === 'image' ? <button key={index} {...stylex.props(styles.imageButton)} onClick={() => onZoom('/api/media/' + block.mediaId)}><img src={'/api/media/' + block.mediaId} alt="Attachment" loading="lazy" {...stylex.props(styles.image)} /></button> : undefined)}
      {message.role === 'assistant' && text && <ResponseActions text={text} time={message.ts} isLatest={lastAssistantSeq?.seq === message.seq} canRetry={!isRunning && !!lastUserMessage && lastAssistantSeq?.seq === message.seq} canBranch={!!chat.sessionId} notify={notify} onRetry={() => { if (lastUserMessage) void retryFrom(lastUserMessage); }} onBranch={() => { void branchFrom(message); }} />}
    </article>;
  }
}

const USER_COLLAPSE_LINES = 8;

function UserText({ text, isExpanded, onExpand }: { text: string; isExpanded: boolean; onExpand: () => void }) {
  const isLong = !isExpanded && (text.split('\n').length > USER_COLLAPSE_LINES || text.length > 600);
  return <><div {...stylex.props(styles.userText, isLong && styles.userClamp)}>{text}</div>{isLong && <button type="button" {...stylex.props(styles.showMore)} onClick={onExpand}>Show more</button>}</>;
}

function ResponseActions({ text, time, canRetry, canBranch, isLatest, notify, onRetry, onBranch }: { text: string; time?: number; canRetry: boolean; canBranch: boolean; isLatest: boolean; notify: (text: string, kind?: 'success' | 'error') => void; onRetry: () => void; onBranch: () => void }) {
  const [isCopied, setCopied] = useState(false);
  useEffect(() => { if (!isCopied) return; const timer = setTimeout(() => setCopied(false), 1800); return () => clearTimeout(timer); }, [isCopied]);
  const clock = formatClock(time);
  return <div data-response-actions="" {...stylex.props(styles.actions, isLatest && styles.actionsVisible)}>
    <button type="button" aria-label={isCopied ? 'Copied' : 'Copy response'} title="Copy" {...stylex.props(styles.action)} onClick={async () => {
      try { await navigator.clipboard.writeText(text); setCopied(true); }
      catch { notify('Could not copy. Select the text to copy it.', 'error'); }
    }}>{isCopied ? <Check size={16} strokeWidth={ICON_STROKE} /> : <Copy size={16} strokeWidth={ICON_STROKE} />}</button>
    {canRetry && <button type="button" aria-label="Retry response" title="Retry" {...stylex.props(styles.action)} onClick={onRetry}><RotateCcw size={16} strokeWidth={ICON_STROKE} /></button>}
    {canBranch && <button type="button" aria-label="Branch conversation" title="Branch" {...stylex.props(styles.action)} onClick={onBranch}><GitBranch size={16} strokeWidth={ICON_STROKE} /></button>}
    {clock && <time {...stylex.props(styles.clock)} dateTime={new Date(clock.ms).toISOString()}>{clock.label}</time>}
  </div>;
}

function toMilliseconds(ts?: number) {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return;
  return ts > 1e12 ? ts : ts * 1000;
}

function formatClock(ts?: number) {
  const ms = toMilliseconds(ts);
  return ms === undefined ? undefined : { ms, label: new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) };
}

function dayLabel(ts?: number) {
  const ms = toMilliseconds(ts);
  if (ms === undefined) return '';
  const date = new Date(ms); const today = new Date(); today.setHours(0, 0, 0, 0);
  const start = new Date(date); start.setHours(0, 0, 0, 0);
  const days = Math.round((today.getTime() - start.getTime()) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString([], { month: 'long', day: 'numeric', year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

function formatElapsed(seconds: number) {
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function readBranchId(value: unknown) {
  if (typeof value !== 'object' || value === null) return;
  const result = Reflect.get(value, 'result');
  const session = typeof result === 'object' && result !== null ? Reflect.get(result, 'session') : undefined;
  const candidates = [Reflect.get(value, 'sessionId'), Reflect.get(value, 'id'), typeof result === 'object' && result !== null ? Reflect.get(result, 'sessionId') ?? Reflect.get(result, 'id') : undefined, typeof session === 'object' && session !== null ? Reflect.get(session, 'id') : undefined];
  return candidates.find((candidate): candidate is string => typeof candidate === 'string' && candidate.length > 0);
}

function ResponseMarkdown({ sessionId, text, notify, onZoom, isStreaming = false }: { sessionId?: string; text: string; notify: (text: string, kind?: 'success' | 'error') => void; onZoom: (src: string) => void; isStreaming?: boolean }) {
  return <MarkdownContext value={{ text, notify, onZoom, isStreaming }}><div className="markdown"><ReactMarkdown remarkPlugins={markdownPlugins} rehypePlugins={highlightPlugins} components={markdownComponents} urlTransform={url => defaultUrlTransform(sessionFileUrl(url, sessionId))}>{text}</ReactMarkdown></div></MarkdownContext>;
}

const MarkdownContext = createContext<{ text: string; isStreaming: boolean; notify: (text: string, kind?: 'success' | 'error') => void; onZoom: (src: string) => void }>({ text: '', isStreaming: false, notify: () => {}, onZoom: () => {} });
const markdownComponents: Components = {
  pre: function MarkdownCode({ children, node }) {
    const { text, notify, isStreaming } = useContext(MarkdownContext);
    return <CodeBlock notify={notify} isIncomplete={isStreaming && !/(?:^|\n)\s*(?:`{3,}|~{3,})\s*$/.test(text.slice(node?.position?.start.offset, node?.position?.end.offset))}>{children}</CodeBlock>;
  },
  table: ({ children }) => <div role="region" aria-label="Response table" tabIndex={0} {...stylex.props(styles.tableScroll)}><table>{children}</table></div>,
  img: function MarkdownImage({ src, alt }) {
    const { onZoom } = useContext(MarkdownContext);
    return <button {...stylex.props(styles.imageButton)} onClick={() => src && onZoom(src)}><img src={src} alt={alt || 'Attachment'} loading="lazy" {...stylex.props(styles.image)} /></button>;
  },
  a: ({ href, children, title }) => {
    if (!title?.startsWith(CITATION_TITLE_PREFIX)) return <a href={href} title={title} target="_blank" rel="noopener noreferrer">{children}</a>;
    const host = href && URL.canParse(href) ? new URL(href).hostname.replace(/^www\./, '') : '';
    return <span className="citation-wrap"><a href={href} aria-label={title} {...stylex.props(styles.citation)} target="_blank" rel="noopener noreferrer">{children}</a><span role="tooltip" className="citation-card"><span className="citation-title">{title.slice(CITATION_TITLE_PREFIX.length)}</span>{host && <span className="citation-host">{host}</span>}</span></span>;
  },
};

const styles = stylex.create({
  turnList: { display: 'flex', flexDirection: 'column', maxHeight: '55svh', overflowY: 'auto', gap: 4 },
  turnButton: { textAlign: 'left', padding: '10px 12px', borderWidth: 0, borderRadius: radius.md, backgroundColor: { default: 'transparent', ':hover': tokens.hover }, color: tokens.text, fontSize: '.875rem', lineHeight: 1.45, overflowWrap: 'anywhere', cursor: 'pointer' },
  messages: { height: '100%', width: '100%', minWidth: 0 },
  scroller: { overflowX: 'hidden', overflowAnchor: 'none', overscrollBehaviorY: 'contain' },
  row: { display: 'flex', flexDirection: 'column', width: '100%', minWidth: 0, maxWidth: 736, margin: '0 auto', padding: '0 max(20px, env(safe-area-inset-right)) 20px max(20px, env(safe-area-inset-left))', alignItems: 'stretch' },
  activityRow: { paddingBottom: 4 },
  assistantRow: { paddingBottom: 12 },
  firstRow: { paddingTop: 'calc(var(--header-height) + 20px)' },
  bottomSpace: { height: 'calc(var(--composer-height) + var(--workspace-height, 0px))' },
  message: { minWidth: 0, maxWidth: '100%', flexShrink: 0 },
  user: { alignSelf: 'flex-end', backgroundColor: tokens.bubble, borderRadius: radius.lg, padding: '10px 16px', maxWidth: '85%', fontSize: '.9375rem', lineHeight: 1.55 },
  userText: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  userClamp: { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 8, overflow: 'hidden' },
  showMore: { marginTop: 4, padding: 0, borderWidth: 0, backgroundColor: 'transparent', color: tokens.muted, fontSize: '.8125rem', textDecoration: 'underline', textUnderlineOffset: 3, minHeight: 28 },
  actions: { display: 'flex', alignItems: 'center', gap: 2, marginTop: 8, marginLeft: -6, color: tokens.muted, opacity: { default: 0, ':focus-within': 1 }, transition: 'opacity .15s ease', '@media (pointer: coarse)': { opacity: 1 } },
  actionsVisible: { opacity: 1 },
  action: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30, borderWidth: 0, borderRadius: radius.sm, backgroundColor: { default: 'transparent', ':hover': tokens.hover }, color: tokens.muted, padding: 0, '@media (pointer: coarse)': { width: 36, height: 36 } },
  clock: { marginLeft: 8, fontSize: '.75rem', color: tokens.faint, fontVariantNumeric: 'tabular-nums' },
  day: { display: 'flex', alignItems: 'center', gap: 12, color: tokens.faint, fontSize: '.75rem', '::before': { content: '""', flex: 1, height: 1, backgroundColor: tokens.border }, '::after': { content: '""', flex: 1, height: 1, backgroundColor: tokens.border } },
  dayLabel: { flexShrink: 0 },
  citation: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 20, minHeight: 20, padding: '0 6px', margin: '0 2px', borderRadius: radius.sm, backgroundColor: { default: tokens.fill, ':hover': tokens.hover }, color: tokens.muted, fontFamily: tokens.font, fontSize: '0.6875rem', fontWeight: 600, lineHeight: 1.3, textDecoration: 'none', verticalAlign: 'middle' },
  code: { minWidth: 0, maxWidth: '100%', borderRadius: radius.md, borderWidth: 1, borderStyle: 'solid', borderColor: tokens.border, overflow: 'hidden', marginTop: 12, marginBottom: 16, backgroundColor: tokens.surface },
  codeHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', minHeight: 36, padding: '2px 2px 0 14px', fontSize: '0.75rem', color: tokens.muted },
  codeLanguage: { fontFamily: tokens.font },
  visual: { display: 'block', width: '100%', height: PREVIEW_HEIGHT, maxWidth: '100%', minWidth: 0, borderWidth: 0, backgroundColor: tokens.canvas },
  previewSource: { height: PREVIEW_HEIGHT, overflow: 'auto' },
  tableScroll: { overflowX: 'auto', maxWidth: '100%', minWidth: 0, overscrollBehaviorX: 'contain', marginTop: 12, marginBottom: 16 },
  fileAttachment: { display: 'flex', alignItems: 'center', gap: 10, padding: '12px 0', color: tokens.text, fontSize: '.875rem', overflowWrap: 'anywhere', textDecoration: 'none' },
  imageButton: { borderWidth: 0, padding: 0, backgroundColor: 'transparent', display: 'block', width: '100%', maxWidth: '100%', cursor: 'zoom-in' },
  image: { display: 'block', width: '100%', height: 'clamp(160px, 52vw, 320px)', objectFit: 'contain', borderRadius: radius.lg },
  diagram: { height: PREVIEW_HEIGHT, margin: 0, padding: 16, overflow: 'auto', maxWidth: '100%', backgroundColor: tokens.mediaWhite },
  working: { display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.8125rem', color: tokens.muted, paddingTop: 2 },
  elapsed: { color: tokens.faint, fontVariantNumeric: 'tabular-nums' },
  pulse: { display: 'inline-block', width: 8, height: 8, backgroundColor: tokens.text, borderRadius: '50%' },
  errorCard: { display: 'flex', alignItems: 'flex-start', gap: 10, padding: '12px 12px 12px 14px', borderRadius: radius.lg, backgroundColor: 'color-mix(in srgb, var(--danger) 10%, transparent)', boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--danger) 22%, transparent)', fontSize: '.875rem', lineHeight: 1.5, flexWrap: 'wrap' },
  errorIcon: { color: tokens.danger, flexShrink: 0, marginTop: 1 },
  errorCopy: { display: 'flex', flexDirection: 'column', gap: 2, flex: 1, minWidth: 180, overflowWrap: 'anywhere', color: tokens.muted },
  errorTitle: { color: tokens.text, fontWeight: 600 },
});
