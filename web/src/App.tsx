import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { VirtuosoHandle } from 'react-virtuoso';
import * as stylex from '@stylexjs/stylex';
import { ArrowDown, Check, CircleAlert, Ellipsis, EyeOff, Menu, PanelLeftClose, PanelLeftOpen, SquarePen, X } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion, usePresence, useReducedMotion } from 'motion/react';
import { useChat } from './chat';
import { isRecord } from './responses';
import { usePushNotifications } from './notifications';
import type { ChatSession, Toast, RunOptions } from './types';
import { tokens, radius, elevation } from './tokens.stylex';
import { Sidebar } from './Sidebar';
import { Composer } from './Composer';
import { Button } from './Button';
import { Dialog, DialogActions, DialogDescription } from './Dialog';
import { BrowserLive } from './BrowserLive';
import { BrowserPanel } from './BrowserPanel';
import { ImagePreview } from './ImagePreview';
import { Settings } from './Settings';
import { SessionWorkspace, type SessionWorkspaceState } from './SessionWorkspace';
import { RenameConversation, SessionMenu, type SessionMenuTarget } from './SessionMenu';
import { applyTheme, loadTheme, watchSystemTheme, THEME_STORAGE_KEY, applyTextSize, loadTextSize, TEXT_SIZE_STORAGE_KEY, type Theme } from './theme';
import { ICON_STROKE, SESSION_MENU_LABEL, DELETE_CONVERSATION_TITLE, OPEN_DIALOG_SELECTOR, Sheet, DialogBackdropReset, IconButton, focusDialogSurface, resolveDialogReturnFocus, trapDialogFocus, styles as ui } from './ui';

const Messages = lazy(() => import('./Messages').then(module => ({ default: module.Messages })));
const Workspace = lazy(() => import('./Workspace').then(module => ({ default: module.Workspace })));
const Artifacts = lazy(() => import('./Artifacts').then(module => ({ default: module.Artifacts })));
const ZOOM_GESTURE_EVENTS = ['gesturestart', 'gesturechange'];
const TOAST_STACK_LIMIT = 3;
const TOAST_DURATION = 3_000;
const TOAST_ERROR_DURATION = 6_000;
const TOAST_HIDDEN = { opacity: 0, y: -16, scale: .96 };
const latestMessage = { index: 'LAST', align: 'end' } as const;
const SWIPE_AXIS_THRESHOLD = 10;
const DRAWER_SWIPE_DISTANCE = 48;
const HORIZONTAL_GESTURE_RATIO = 1.25;
type Panel = 'settings' | 'browser' | 'workspace' | 'files';
const panelsByPath: Record<string, Panel | undefined> = { '/settings': 'settings', '/tabs': 'browser', '/workspace': 'workspace', '/files': 'files' };

export function App() {
  const chat = useChat();
  const shouldReduceMotion = useReducedMotion();
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const themeRef = useRef(theme); themeRef.current = theme;
  const [textSize, setTextSize] = useState(loadTextSize);
  const [announcement, setAnnouncement] = useState('');
  const announcedRunRef = useRef({ sessionId: chat.sessionId, isRunning: false });
  const [isDrawer, setDrawer] = useState(false);
  const [isDesktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [menuSession, setMenuSession] = useState<SessionMenuTarget>();
  const [renameTarget, setRenameTarget] = useState<Pick<ChatSession, 'id' | 'title'>>();
  const [panel, setPanel] = useState<Panel | undefined>(() => panelsByPath[location.pathname]);
  const [filesSessionId, setFilesSessionId] = useState<string | undefined>(() => new URLSearchParams(location.search).get('session') ?? undefined);
  const [runOptions, setRunOptions] = useState<RunOptions>();
  const [requestedWorkspacePanel, setRequestedWorkspacePanel] = useState<{ sessionId: string; panel: 'agents' | 'todos' | 'summary'; key: number }>();
  const changeWorkspaceHeight = useCallback((height: number) => { viewportRef.current?.style.setProperty('--workspace-height', `${height}px`); }, []);
  const [workspaceState, setWorkspaceState] = useState<SessionWorkspaceState>();
  const [sidechat, setSidechat] = useState<{ messageId: string; text: string }>();
  const [sidechatPrompt, setSidechatPrompt] = useState('');
  const [isStartingSidechat, setStartingSidechat] = useState(false);
  const [browserTarget, setBrowserTarget] = useState<string>();
  const [browserPreviewTarget, setBrowserPreviewTarget] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<Pick<ChatSession, 'id' | 'title'>>();
  const [zoom, setZoom] = useState<string>();
  const [draft, setDraft] = useState(''); const [revision, setRevision] = useState(0);
  const [isKeyboardOpen, setKeyboardOpen] = useState(false);
  const [localToasts, setLocalToasts] = useState<Toast[]>([]);
  const listRef = useRef<VirtuosoHandle>(null);
  const [canJump, setCanJump] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const effectiveFilesSessionId = filesSessionId ?? chat.sessionId;
  const listedTitle = chat.sessions.find(session => session.id === chat.sessionId)?.title;
  const firstPrompt = chat.messages.find(message => message.role === 'user')?.blocks.flatMap(block => block.type === 'text' ? [block.text] : []).join(' ').replace(/^\[첨부 (?:이미지|파일)\][\s\S]*?\n\n/, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const sessionTitle = listedTitle || firstPrompt || (chat.sessionId ? 'Conversation' : 'New chat');
  const [unseenCount, setUnseenCount] = useState(0);
  const seenCountRef = useRef(0);
  const visibleMessageCount = chat.messages.filter(message => message.role === 'user' || message.role === 'assistant' && message.blocks.some(block => block.type === 'text')).length;
  const toasts = [...chat.toasts, ...localToasts].sort((first, second) => first.createdAt - second.createdAt);

  const isAtBottomRef = useRef(true);
  function changeAtBottom(isAtBottom: boolean) { isAtBottomRef.current = isAtBottom; setCanJump(!isAtBottom); if (isAtBottom) { seenCountRef.current = visibleMessageCount; setUnseenCount(0); } }
  useEffect(() => {
    if (isAtBottomRef.current) { seenCountRef.current = visibleMessageCount; setUnseenCount(0); }
    else setUnseenCount(Math.max(0, visibleMessageCount - seenCountRef.current));
  }, [visibleMessageCount]);
  useEffect(() => { seenCountRef.current = 0; setUnseenCount(0); }, [chat.sessionId]);

  function notify(message: string, kind: 'success' | 'error' = 'success') {
    const id = crypto.randomUUID(); setLocalToasts(current => [...current, { id, createdAt: Date.now(), message, tone: kind }]);
  }
  const notifications = usePushNotifications(chat, notify);
  const dismissToast = useCallback((id: string) => { chat.dismissToast(id); setLocalToasts(current => current.filter(toast => toast.id !== id)); }, [chat.dismissToast]);
  function changeTextSize(size: number) {
    applyTextSize(size); setTextSize(size);
    try { localStorage.setItem(TEXT_SIZE_STORAGE_KEY, String(size)); }
    catch { notify('Text size changed, but your browser could not save the preference.', 'error'); }
  }
  useEffect(() => watchSystemTheme(() => themeRef.current, () => setTheme(current => current)), []);
  function changeTheme(next: Theme) {
    applyTheme(next); setTheme(next);
    try { localStorage.setItem(THEME_STORAGE_KEY, next); }
    catch { notify('Theme changed, but your browser could not save the preference.', 'error'); }
  }
  function newChat() { chat.newChat(); setBrowserPreviewTarget(undefined); setRunOptions(undefined); setDraft(''); setRevision(value => value + 1); setDrawer(false); setMenuSession(undefined); changeAtBottom(true); }
  function newIncognitoChat() { newChat(); setRunOptions({ mode: 'incognito' }); }
  function openSession(id: string) { void chat.openSession(id); setBrowserPreviewTarget(undefined); setRunOptions(undefined); setDraft(''); setRevision(value => value + 1); setDrawer(false); setMenuSession(undefined); changeAtBottom(true); }
  function openPanel(next: Panel, targetId?: string) { const sessionId = targetId ?? chat.sessionId; setBrowserTarget(next === 'browser' ? targetId : undefined); if (next === 'files') setFilesSessionId(sessionId); setPanel(next); setDrawer(false); history.pushState({ panel: next }, '', next === 'browser' ? '/tabs' : next === 'files' && sessionId ? '/files?session=' + encodeURIComponent(sessionId) : '/' + next); }
  function closePanel() { setPanel(undefined); setBrowserTarget(undefined); history.replaceState({}, '', chat.sessionId ? '/c/' + encodeURIComponent(chat.sessionId) : '/'); }
  function composeContext({ text }: { messageId: string; text: string }) { setDraft(current => `${text.split('\n').map(line => '> ' + line).join('\n')}\n\n${current}`); requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('#draft')?.focus({ preventScroll: true })); }
  function askSidechat(context: { messageId: string; text: string }) { setSidechatPrompt(''); setSidechat(context); }
  async function startSidechat() {
    if (!sidechat || !chat.sessionId || !sidechatPrompt.trim() || isStartingSidechat) return;
    setStartingSidechat(true);
    try {
      const response = await chat.request(`/api/native/sessions/${encodeURIComponent(chat.sessionId)}/command`, {
        method: 'POST', body: JSON.stringify({ command: 'sidechat', prompt: sidechatPrompt.trim(), quote: sidechat.text }),
      });
      const value: unknown = await response.json();
      const result = isRecord(value) && isRecord(value.result) ? value.result : undefined;
      const id = result && typeof result.id === 'string' ? result.id : undefined;
      if (!id) throw new Error('Aside did not return a side chat.');
      setSidechat(undefined); setSidechatPrompt(''); openSession(id); void chat.refreshSessions();
    } catch { notify('Could not start the side chat. Your message is still here.', 'error'); }
    finally { setStartingSidechat(false); }
  }

  useEffect(() => { if (chat.recoveredDraft !== undefined) { setDraft(current => current ? current + '\n\n' + chat.recoveredDraft : chat.recoveredDraft || ''); chat.clearRecoveredDraft(); } }, [chat.recoveredDraft, chat.clearRecoveredDraft]);
  useEffect(() => {
    const previous = announcedRunRef.current;
    setAnnouncement(chat.isRunning ? 'Response in progress.' : previous.isRunning && previous.sessionId === chat.sessionId ? 'Response ended.' : '');
    announcedRunRef.current = { sessionId: chat.sessionId, isRunning: chat.isRunning };
  }, [chat.isRunning, chat.sessionId]);
  useEffect(() => {
    const preventZoom = (event: Event) => event.preventDefault();
    ZOOM_GESTURE_EVENTS.forEach(event => document.addEventListener(event, preventZoom, { passive: false }));
    return () => ZOOM_GESTURE_EVENTS.forEach(event => document.removeEventListener(event, preventZoom));
  }, []);
  useEffect(() => {
    let swipe: { id: number; x: number; y: number; horizontal: boolean } | undefined;
    function startSwipe(event: TouchEvent) {
      swipe = undefined;
      const target = event.target;
      if (event.touches.length !== 1 || !(target instanceof Element) || !matchMedia('(max-width: 820px)').matches) return;
      if (target.closest('input, textarea, select, [contenteditable="true"], [data-selectable="true"], [aria-label="Live browser preview"], [popover]') || horizontalScroller(target)) return;
      const dialog = target.closest('dialog, [data-app-dialog]');
      if (dialog ? dialog.getAttribute('aria-label') !== 'Conversation menu' : !target.closest('main[aria-label="Chat"]')) return;
      const touch = event.touches[0];
      swipe = { id: touch.identifier, x: touch.clientX, y: touch.clientY, horizontal: false };
    }
    function moveSwipe(event: TouchEvent) {
      if (!swipe) return;
      if (event.touches.length !== 1) { swipe = undefined; return; }
      const touch = [...event.touches].find(touch => touch.identifier === swipe?.id);
      if (!touch) return;
      const dx = Math.abs(touch.clientX - swipe.x);
      const dy = Math.abs(touch.clientY - swipe.y);
      if (!swipe.horizontal) {
        if (Math.max(dx, dy) < SWIPE_AXIS_THRESHOLD) return;
        if (dx <= dy * HORIZONTAL_GESTURE_RATIO) { swipe = undefined; return; }
        swipe.horizontal = true;
      }
      if (event.cancelable) event.preventDefault();
    }
    function finishSwipe(event: TouchEvent) {
      const current = swipe; swipe = undefined;
      if (!current?.horizontal || event.type === 'touchcancel') return;
      const touch = [...event.changedTouches].find(touch => touch.identifier === current.id);
      if (!touch) return;
      const dx = touch.clientX - current.x;
      if (Math.abs(dx) < DRAWER_SWIPE_DISTANCE || document.querySelector('[popover]:popover-open')) return;
      if (dx > 0 && !isDrawer && !document.querySelector(OPEN_DIALOG_SELECTOR)) setDrawer(true);
      else if (dx < 0 && isDrawer) { setMenuSession(undefined); setDrawer(false); }
    }
    function preventHorizontalNavigation(event: WheelEvent) {
      if (event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY) * HORIZONTAL_GESTURE_RATIO) return;
      const scroller = event.target instanceof Element ? horizontalScroller(event.target) : undefined;
      if (scroller && (event.deltaX < 0 ? scroller.scrollLeft > 0 : scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1)) return;
      if (event.cancelable) event.preventDefault();
    }
    function horizontalScroller(target: Element) {
      for (let element: Element | null = target; element; element = element.parentElement) {
        if (element.scrollWidth > element.clientWidth + 1 && /^(auto|scroll)$/.test(getComputedStyle(element).overflowX)) return element;
      }
    }
    document.addEventListener('touchstart', startSwipe, { passive: true, capture: true });
    document.addEventListener('touchmove', moveSwipe, { passive: false, capture: true });
    document.addEventListener('touchend', finishSwipe, true);
    document.addEventListener('touchcancel', finishSwipe, true);
    document.addEventListener('wheel', preventHorizontalNavigation, { passive: false, capture: true });
    return () => {
      document.removeEventListener('touchstart', startSwipe, true);
      document.removeEventListener('touchmove', moveSwipe, true);
      document.removeEventListener('touchend', finishSwipe, true);
      document.removeEventListener('touchcancel', finishSwipe, true);
      document.removeEventListener('wheel', preventHorizontalNavigation, true);
    };
  }, [isDrawer]);
  useEffect(() => {
    const onPop = () => { setPanel(panelsByPath[location.pathname]); setFilesSessionId(new URLSearchParams(location.search).get('session') ?? undefined); setDrawer(false); setMenuSession(undefined); setDraft(''); setRevision(value => value + 1); changeAtBottom(true); };
    window.addEventListener('popstate', onPop); return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => {
    if (!chat.isReady || !('serviceWorker' in navigator)) return;
    function openNotification(event: MessageEvent<unknown>) {
      if (typeof event.data !== 'object' || event.data === null || Reflect.get(event.data, 'type') !== 'open-conversation') return;
      const url = Reflect.get(event.data, 'url');
      if (typeof url !== 'string') return;
      let target: URL;
      try { target = new URL(url, location.origin); } catch { return; }
      if (target.origin !== location.origin || !/^\/c\/[A-Za-z0-9]{12,32}$/.test(target.pathname)) return;
      if (location.pathname !== target.pathname) history.pushState({}, '', target.pathname);
      setPanel(undefined); setBrowserTarget(undefined); setDrawer(false); setMenuSession(undefined); setRenameTarget(undefined); setDeleteTarget(undefined); setZoom(undefined);
      openSession(target.pathname.slice(3));
      event.ports[0]?.postMessage(target.pathname);
    }
    navigator.serviceWorker.addEventListener('message', openNotification);
    return () => navigator.serviceWorker.removeEventListener('message', openNotification);
  }, [chat.isReady, chat.openSession]);
  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const updateHeight = () => header.parentElement?.style.setProperty('--header-height', header.getBoundingClientRect().height + 'px');
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let expandedHeight = viewport.height;
    let viewportWidth = viewport.width;
    const resize = () => {
      if (viewport.width !== viewportWidth) { expandedHeight = viewport.height; viewportWidth = viewport.width; }
      expandedHeight = Math.max(expandedHeight, viewport.height);
      const root = viewportRef.current;
      if (!root) return;
      // 핀치 줌(트랙패드·터치) 중에는 브라우저 기본 확대에 맡긴다. 화면을 줌 영역에 맞춰 다시 배치하면 확대가 아니라 앱이 쪼그라든다.
      if (Math.abs(viewport.scale - 1) > .01) {
        setKeyboardOpen(false);
        root.style.removeProperty('height'); root.style.removeProperty('top');
        root.style.setProperty('--keyboard-tools-display', 'none'); root.style.removeProperty('--composer-bottom-padding');
        return;
      }
      const isKeyboardVisible = document.activeElement?.id === 'draft' && matchMedia('(pointer: coarse)').matches && expandedHeight - viewport.height > 150;
      setKeyboardOpen(isKeyboardVisible);
      root.style.height = viewport.height + 'px';
      root.style.top = viewport.offsetTop + 'px';
      root.style.setProperty('--keyboard-tools-display', isKeyboardVisible ? 'flex' : 'none');
      if (isKeyboardVisible) root.style.setProperty('--composer-bottom-padding', '6px');
      else root.style.removeProperty('--composer-bottom-padding');
    };
    resize(); viewport.addEventListener('resize', resize); viewport.addEventListener('scroll', resize);
    document.addEventListener('focusin', resize); document.addEventListener('focusout', resize);
    return () => { viewport.removeEventListener('resize', resize); viewport.removeEventListener('scroll', resize); document.removeEventListener('focusin', resize); document.removeEventListener('focusout', resize); };
  }, []);
  useEffect(() => {
    let frame = 0;
    // 떠날 때 맨 아래를 보고 있던 경우에만 돌아와서 최신으로 붙인다. 위로 올려 읽던 위치는 그대로 둔다.
    let wasAtBottom = true;
    const returnToLatest = () => {
      if (document.visibilityState === 'hidden') { wasAtBottom = isAtBottomRef.current; return; }
      if (wasAtBottom) pinToLatest();
    };
    const pinToLatest = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => listRef.current?.scrollToIndex(latestMessage));
    };
    const onWindowFocus = () => { if (matchMedia('(pointer: fine)').matches && isAtBottomRef.current) pinToLatest(); };
    document.addEventListener('visibilitychange', returnToLatest);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('pageshow', returnToLatest);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', returnToLatest); window.removeEventListener('focus', onWindowFocus); window.removeEventListener('pageshow', returnToLatest); };
  }, []);

  return <MotionConfig reducedMotion="user"><div ref={viewportRef} {...stylex.props(styles.app)}><DialogBackdropReset />
    <div id="desktop-conversations" {...stylex.props(styles.desktopSidebar, !isDesktopSidebarOpen && styles.sidebarHidden)}><Sidebar chat={chat} onNew={newChat} onNewIncognito={newIncognitoChat} onOpen={openSession} onSettings={() => openPanel('settings')} onBrowser={() => openPanel('browser')} onMenu={setMenuSession} /></div>
    <main aria-label="Chat" {...stylex.props(styles.main)}>
      <div className="sr-only" role="status" aria-atomic="true">{announcement}</div>
      <header ref={headerRef} id="header" {...stylex.props(styles.header)}>
        <div {...stylex.props(styles.headerLeft)}><span {...stylex.props(styles.desktopMenu)}><IconButton label={isDesktopSidebarOpen ? 'Hide conversations' : 'Show conversations'} style={{ width: 40, height: 40 }} aria-controls="desktop-conversations" aria-expanded={isDesktopSidebarOpen} onClick={() => setDesktopSidebarOpen(open => !open)}>{isDesktopSidebarOpen ? <PanelLeftClose size={20} strokeWidth={ICON_STROKE} aria-hidden="true" /> : <PanelLeftOpen size={20} strokeWidth={ICON_STROKE} aria-hidden="true" />}</IconButton></span><span {...stylex.props(styles.mobileMenu)}><IconButton label="Open conversations" style={{ width: 40, height: 40 }} aria-haspopup="dialog" aria-expanded={isDrawer} onClick={() => setDrawer(true)}><Menu size={20} strokeWidth={ICON_STROKE} aria-hidden="true" /></IconButton></span><div {...stylex.props(styles.heading)}><span title={sessionTitle} {...stylex.props(styles.title)}>{sessionTitle}</span></div></div>
        <div {...stylex.props(styles.headerActions)}><IconButton label="New chat" style={{ height: 40 }} onClick={newChat}><SquarePen size={19} strokeWidth={ICON_STROKE} aria-hidden="true" /></IconButton>{chat.sessionId && !chat.authError && <IconButton disabled={!chat.isReady || chat.isOpening} label={SESSION_MENU_LABEL} style={{ height: 40 }} aria-haspopup="menu" aria-expanded={menuSession?.id === chat.sessionId} onClick={event => { const id = chat.sessionId; if (menuSession) setMenuSession(undefined); else if (id) setMenuSession({ id, title: sessionTitle, anchor: event.currentTarget }); }}><Ellipsis aria-hidden="true" size={20} strokeWidth={ICON_STROKE} /></IconButton>}</div>
      </header>
      {chat.authError && <div role="alert" {...stylex.props(styles.notice)}><span>Connect to load your conversations.</span><button {...stylex.props(styles.noticeAction)} onClick={() => openPanel('settings')}>Settings</button></div>}
      {chat.isReady && !chat.isConnected && !chat.authError && <div role="status" {...stylex.props(styles.connectionNotice)}>Reconnecting… You can still send a message.</div>}
      {runOptions?.mode === 'incognito' && !chat.sessionId && <div role="status" {...stylex.props(styles.incognito)}><EyeOff size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />Incognito chat</div>}
      <div {...stylex.props(styles.scrollRegion)}>
        {chat.isOpening || !chat.isReady ? <ConversationLoading /> : chat.messages.length || chat.pendingPrompt !== undefined || chat.isRunning || chat.liveAssistant?.text ? <Suspense fallback={<ConversationLoading />}><Messages key={chat.sessionId} chat={chat} listRef={listRef} onAtBottomChange={changeAtBottom} notify={notify} onZoom={setZoom} onOpenSession={openSession} onComposeContext={composeContext} onAskSidechat={askSidechat} agentIds={workspaceState?.sessionId === chat.sessionId ? workspaceState?.agents.map(agent => agent.id) : undefined} /></Suspense> : <EmptyState prompts={recentPrompts(chat.sessions)} onPick={prompt => { setDraft(prompt); requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('#draft')?.focus({ preventScroll: true })); }} />}
        <AnimatePresence>{canJump && !chat.isOpening && <motion.button key="jump" aria-label="Scroll to latest message" {...stylex.props(styles.jump)} initial={{ opacity: 0, scale: .86, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: .9, y: 6 }} transition={{ duration: .16 }} whileTap={{ scale: .9 }} onClick={() => listRef.current?.scrollToIndex(latestMessage)}><ArrowDown size={18} strokeWidth={ICON_STROKE} />{unseenCount > 0 && <span {...stylex.props(styles.jumpCount)} aria-label={`${unseenCount} new`}>{unseenCount > 9 ? '9+' : unseenCount}</span>}</motion.button>}</AnimatePresence>
        {chat.sessionId && chat.isReady && !chat.isOpening && !chat.authError && <BrowserLive key={chat.sessionId} sessionId={chat.sessionId} request={chat.request} isVisible={!panel && !isDrawer && !menuSession && !deleteTarget && !zoom} previewTargetId={browserPreviewTarget} onOpen={targetId => openPanel('browser', targetId)} onClose={() => setBrowserPreviewTarget(undefined)} />}
      </div>
      {chat.isReady && !chat.isOpening && !chat.authError && <SessionWorkspace showToolbar={false} requestedPanel={requestedWorkspacePanel} onHeightChange={changeWorkspaceHeight} chat={chat} notify={notify} onOpenSession={openSession} onOutputs={() => openPanel('files')} onStateChange={setWorkspaceState} />}
      <Composer runOptions={runOptions} chat={chat} onBrowser={() => openPanel('browser')} draft={draft} setDraft={setDraft} revision={revision} notify={notify} textSize={textSize} isKeyboardOpen={isKeyboardOpen} />
    </main>
    <AnimatePresence>{isDrawer && <Drawer key="drawer" onClose={() => { setMenuSession(undefined); setDrawer(false); }}><Sidebar chat={chat} isDrawer onClose={() => { setMenuSession(undefined); setDrawer(false); }} onNew={newChat} onNewIncognito={newIncognitoChat} onOpen={openSession} onSettings={() => openPanel('settings')} onBrowser={() => openPanel('browser')} onMenu={setMenuSession} /></Drawer>}</AnimatePresence>
    <AnimatePresence mode="wait">{panel === 'settings' ? <Dialog key="settings" title="Settings" onClose={closePanel}><Settings onClose={closePanel} chat={chat} notifications={notifications} notify={notify} theme={theme} onThemeChange={changeTheme} textSize={textSize} onTextSizeChange={changeTextSize} onWorkspace={() => openPanel('workspace')} /></Dialog> : panel === 'browser' ? <Sheet key={`browser:${browserTarget ?? "all"}`} title="Browser" isWide onClose={closePanel}><BrowserPanel initialTargetId={browserTarget} sessionId={chat.sessionId} request={chat.request} notify={notify} onClose={closePanel} onOpenPreview={targetId => { setBrowserPreviewTarget(targetId); closePanel(); }} onStart={prompt => { closePanel(); if (!chat.sessionId) newChat(); setDraft(prompt); }} /></Sheet> : panel === 'workspace' ? <Suspense key="workspace" fallback={<Dialog title="Workspace & preferences" onClose={closePanel}><DialogDescription>Loading workspace…</DialogDescription></Dialog>}><Workspace chat={chat} notify={notify} onClose={closePanel} onOpenSession={id => { closePanel(); openSession(id); }} onNewProjectChat={projectId => { closePanel(); newChat(); setRunOptions({ projectId }); }} /></Suspense> : panel === 'files' && effectiveFilesSessionId ? <Suspense key={effectiveFilesSessionId} fallback={<Dialog title="Files & outputs" onClose={closePanel}><DialogDescription>Loading files…</DialogDescription></Dialog>}><Artifacts sessionId={effectiveFilesSessionId} request={chat.request} notify={notify} onZoom={setZoom} onClose={closePanel} /></Suspense> : undefined}</AnimatePresence>
    {menuSession && !chat.authError && <SessionMenu key={menuSession.id} target={menuSession} chat={chat} onClose={() => setMenuSession(undefined)} notify={notify} onRename={setRenameTarget} onDelete={setDeleteTarget} onFiles={id => openPanel('files', id)} onSessionDetails={(id, panel) => { if (chat.sessionId !== id) openSession(id); setRequestedWorkspacePanel({ sessionId: id, panel, key: Date.now() }); }} />}
    <AnimatePresence>{sidechat && <Dialog key="sidechat" title="Ask in side chat" onClose={() => { if (!isStartingSidechat) setSidechat(undefined); }}><blockquote {...stylex.props(styles.sidechatQuote)}>{sidechat.text}</blockquote><label {...stylex.props(styles.sidechatLabel)}>Message<textarea autoFocus rows={3} value={sidechatPrompt} disabled={isStartingSidechat} onChange={event => setSidechatPrompt(event.currentTarget.value)} {...stylex.props(ui.field)} /></label><DialogActions><Button disabled={isStartingSidechat} onClick={() => setSidechat(undefined)}>Cancel</Button><Button variant="primary" disabled={isStartingSidechat || !sidechatPrompt.trim()} onClick={() => { void startSidechat(); }}>{isStartingSidechat ? 'Starting…' : 'Send'}</Button></DialogActions></Dialog>}</AnimatePresence>
    <AnimatePresence>{renameTarget && <RenameConversation key={renameTarget.id} session={renameTarget} chat={chat} onClose={() => setRenameTarget(undefined)} />}</AnimatePresence>
    <AnimatePresence>{deleteTarget && <Dialog key={deleteTarget.id} title={DELETE_CONVERSATION_TITLE} initialFocus={() => document.querySelector<HTMLElement>('[data-app-dialog] button[data-cancel]')} onClose={() => setDeleteTarget(undefined)}><p {...stylex.props(styles.deleteTitle)}>{deleteTarget.title}</p><DialogDescription>This also deletes the original conversation and its files in Aside. This cannot be undone.</DialogDescription><DialogActions><Button data-cancel="" onClick={() => setDeleteTarget(undefined)}>Cancel</Button><Button variant="danger" onClick={() => { setDeleteTarget(undefined); setDrawer(false); void chat.deleteSession(deleteTarget.id); }}>Delete</Button></DialogActions></Dialog>}</AnimatePresence>
    <AnimatePresence>{zoom && <ImagePreview key={zoom} src={zoom} onClose={() => setZoom(undefined)} />}</AnimatePresence>
    <ToastStack toasts={toasts} onDismiss={dismissToast} />
  </div></MotionConfig>;
}

function ConversationLoading() {
  const shouldReduceMotion = useReducedMotion();
  return <div role="region" aria-label="Conversation" aria-busy="true" {...stylex.props(styles.conversationLoading)}>
    <span className="sr-only" role="status">Loading messages…</span>
    <motion.div aria-hidden="true" {...stylex.props(styles.messageSkeleton)} animate={shouldReduceMotion ? undefined : { opacity: [.45, .8, .45] }} transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}>
      <div {...stylex.props(styles.skeletonBubble)} />
      {[92, 84, 58].map(width => <div key={width} style={{ width: `${width}%` }} {...stylex.props(styles.skeletonLine)} />)}
      <div {...stylex.props(styles.skeletonBubble, styles.skeletonBubbleShort)} />
    </motion.div>
  </div>;
}

function recentPrompts(sessions: ChatSession[]) {
  const seen = new Set<string>();
  return sessions.flatMap(session => {
    const prompt = (session.lastPrompt || '').replace(/\s+/g, ' ').trim();
    if (!prompt || prompt.length > 160 || prompt.startsWith('[첨부') || seen.has(prompt)) return [];
    seen.add(prompt); return [prompt];
  }).slice(0, 3);
}

function greeting() {
  const hour = new Date().getHours();
  return hour < 5 ? 'Working late?' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

function EmptyState({ prompts, onPick }: { prompts: string[]; onPick: (prompt: string) => void }) {
  return <div {...stylex.props(styles.empty)}><div {...stylex.props(styles.emptyInner)}>
    <h1 {...stylex.props(styles.emptyTitle)}>{greeting()}</h1>
    {prompts.length > 0 && <div {...stylex.props(styles.recentPrompts)} aria-label="Recent prompts">{prompts.map(prompt => <button key={prompt} type="button" {...stylex.props(styles.recentPrompt)} title={prompt} onClick={() => onPick(prompt)}>{prompt}</button>)}</div>}
  </div></div>;
}

function ToastStack({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: string) => void }) {
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const visibleToasts = toasts.slice(-TOAST_STACK_LIMIT);
  const [portalTarget, setPortalTarget] = useState<HTMLElement>(() => document.body);
  useLayoutEffect(() => {
    const updateTarget = () => setPortalTarget([...document.querySelectorAll<HTMLElement>(OPEN_DIALOG_SELECTOR)].at(-1) ?? document.body);
    updateTarget();
    const observer = new MutationObserver(updateTarget);
    observer.observe(document.body, { attributes: true, attributeFilter: ['open', 'data-open'], childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  const dismissNotification = useCallback((id: string) => {
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement && activeElement.closest('[data-toast-id]')?.getAttribute('data-toast-id') === id) {
      const previous = returnFocusRef.current;
      if (previous?.isConnected && !previous.matches(':disabled') && previous.getClientRects().length) previous.focus({ preventScroll: true });
      else { const dialog = activeElement.closest<HTMLElement>('dialog, [data-app-dialog]'); if (dialog instanceof HTMLDialogElement) focusDialogSurface(dialog); else if (dialog) dialog.focus({ preventScroll: true }); else document.querySelector<HTMLButtonElement>('button[aria-label="New chat"]')?.focus({ preventScroll: true }); }
    }
    onDismiss(id);
  }, [onDismiss]);
  useEffect(() => {
    const overflowCount = Math.max(0, toasts.length - TOAST_STACK_LIMIT);
    toasts.slice(0, overflowCount).forEach(toast => dismissNotification(toast.id));
    const timers = toasts.slice(overflowCount).map(toast => {
      const duration = toast.tone === 'error' ? TOAST_ERROR_DURATION : TOAST_DURATION;
      return window.setTimeout(() => dismissNotification(toast.id), Math.max(0, toast.createdAt + duration - Date.now()));
    });
    return () => timers.forEach(window.clearTimeout);
  }, [toasts, dismissNotification]);
  return createPortal(<div data-toast-stack="" onFocusCapture={event => { if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget instanceof HTMLElement) returnFocusRef.current = event.relatedTarget; }} {...stylex.props(styles.toasts)}><AnimatePresence initial={false}>{visibleToasts.map((toast, index) => {
    const depth = visibleToasts.length - index - 1;
    return <motion.div key={toast.id} data-toast-id={toast.id} {...stylex.props(styles.toast)} style={{ zIndex: index + 1 }} initial={shouldReduceMotion ? { opacity: 0 } : TOAST_HIDDEN} animate={{ opacity: 1, y: depth * 8, scale: 1 - depth * .04 }} exit={shouldReduceMotion ? { opacity: 0 } : TOAST_HIDDEN} transition={{ type: 'tween', duration: shouldReduceMotion ? .12 : .28, ease: [0.22, 1, 0.36, 1] }}><span aria-hidden="true" {...stylex.props(styles.toastIcon)}>{toast.tone === 'error' ? <CircleAlert size={18} strokeWidth={ICON_STROKE} /> : <Check size={18} strokeWidth={ICON_STROKE} />}</span><span role={toast.tone === 'error' ? 'alert' : 'status'} {...stylex.props(styles.toastMessage)}>{toast.message}</span><motion.button type="button" {...stylex.props(styles.toastClose)} style={{ pointerEvents: depth ? 'none' : 'auto' }} tabIndex={depth ? -1 : 0} whileTap={{ scale: .86 }} aria-label="Dismiss notification" onClick={() => dismissNotification(toast.id)}><X size={16} /></motion.button></motion.div>;
  })}</AnimatePresence></div>, portalTarget);
}

function Drawer({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null); const closeRequestedRef = useRef(false); const shouldReduceMotion = useReducedMotion(); const [isPresent, safeToRemove] = usePresence();
  useLayoutEffect(() => { if (isPresent) closeRequestedRef.current = false; else ref.current?.close(); }, [isPresent]);
  useEffect(() => { if (isPresent || !safeToRemove) return; const timer = window.setTimeout(safeToRemove, shouldReduceMotion ? 120 : 240); return () => window.clearTimeout(timer); }, [isPresent, safeToRemove, shouldReduceMotion]);
  useLayoutEffect(() => {
    const dialog = ref.current; returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) { dialog.showModal(); focusDialogSurface(dialog); }
    return () => { if (dialog?.open) dialog.close(); requestAnimationFrame(() => { if (!document.querySelector(OPEN_DIALOG_SELECTOR)) resolveDialogReturnFocus(returnFocusRef.current, 'Conversation menu')?.focus({ preventScroll: true }); }); };
  }, []);
  function requestClose() { if (!isPresent || closeRequestedRef.current) return; closeRequestedRef.current = true; onClose(); }
  return <motion.dialog ref={ref} tabIndex={-1} data-motion-overlay="" style={{ pointerEvents: isPresent ? 'auto' : 'none' }} aria-label="Conversation menu" {...stylex.props(styles.drawer)} onKeyDown={trapDialogFocus} onCancel={event => { event.preventDefault(); requestClose(); }}>
    <motion.button type="button" tabIndex={-1} data-overlay-backdrop="" aria-label="Close conversation menu" {...stylex.props(styles.drawerBackdrop)} initial={{ opacity: 0 }} animate={{ opacity: isPresent ? 1 : 0 }} transition={{ duration: shouldReduceMotion ? .1 : .2 }} onClick={requestClose} />
    <motion.div data-dialog-surface="" {...stylex.props(styles.drawerContent)} initial={shouldReduceMotion ? { opacity: 0 } : { x: -340 }} animate={isPresent ? shouldReduceMotion ? { opacity: 1 } : { x: 0 } : shouldReduceMotion ? { opacity: 0 } : { x: -340 }} transition={shouldReduceMotion ? { duration: .12 } : { duration: .22, ease: [0.22, 1, 0.36, 1] }}>{children}</motion.div>
  </motion.dialog>;
}

const styles = stylex.create({
  sidechatQuote: { margin: '0 0 14px', borderLeftWidth: 2, borderLeftStyle: 'solid', borderLeftColor: tokens.border, padding: '4px 12px', maxHeight: '25svh', overflowY: 'auto', color: tokens.muted, fontSize: '.875rem', lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  sidechatLabel: { display: 'flex', flexDirection: 'column', gap: 8, fontSize: '.875rem' },
  app: { display: 'flex', width: '100%', height: '100dvh', overflow: 'hidden', position: 'fixed', top: 0, left: 0, color: tokens.text, backgroundColor: tokens.canvas },
  desktopSidebar: { width: 288, flexShrink: 0, height: '100%', borderRightWidth: 1, borderRightStyle: 'solid', borderRightColor: tokens.border, '@media (max-width: 820px)': { display: 'none' } },
  main: { display: 'flex', flexDirection: 'column', position: 'relative', height: '100%', minHeight: 0, minWidth: 0, flex: 1 },
  header: { position: 'absolute', top: 0, left: 0, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 60, padding: 'calc(10px + env(safe-area-inset-top)) max(14px, env(safe-area-inset-right)) 10px max(14px, env(safe-area-inset-left))', backgroundColor: tokens.canvas, borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: tokens.border, zIndex: 3, pointerEvents: 'none' },
  headerLeft: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 },
  heading: { display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 },
  headerActions: { display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0, pointerEvents: 'auto' },
  sidebarHidden: { display: 'none' },
  desktopMenu: { display: 'inline-flex', pointerEvents: 'auto', '@media (max-width: 820px)': { display: 'none' } },
  mobileMenu: { display: 'none', pointerEvents: 'auto', '@media (max-width: 820px)': { display: 'inline-flex' } },
  title: { fontSize: '.9375rem', lineHeight: 1.3, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  subtitle: { color: tokens.muted, fontSize: '.75rem', lineHeight: 1.25, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  scrollRegion: { position: 'relative', flex: 1, minHeight: 0, minWidth: 0 },
  empty: { display: 'flex', height: '100%', flex: 1, alignItems: 'center', justifyContent: 'center', padding: '0 20px calc(var(--composer-height) + 48px)', textAlign: 'center' },
  emptyInner: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20, width: '100%', maxWidth: 560, minWidth: 0 },
  recentPrompts: { display: 'flex', flexDirection: 'column', gap: 6, width: '100%' },
  recentPrompt: { display: 'block', width: '100%', padding: '10px 14px', borderWidth: 0, borderRadius: radius.lg, backgroundColor: { default: 'transparent', ':hover': tokens.hover }, boxShadow: `inset 0 0 0 1px ${tokens.border}`, color: tokens.muted, fontSize: '.875rem', lineHeight: 1.45, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  emptyTitle: { fontFamily: 'var(--font-body)', fontSize: '1.75rem', lineHeight: 1.3, letterSpacing: '-.4px', fontWeight: 400, margin: 0, '@media (max-width: 375px)': { fontSize: '1.5rem' } },
  conversationLoading: { display: 'flex', height: '100%', alignItems: 'flex-end', padding: '20px max(20px, env(safe-area-inset-right)) calc(var(--composer-height) + 28px) max(20px, env(safe-area-inset-left))', minWidth: 0 },
  messageSkeleton: { display: 'flex', flexDirection: 'column', gap: 12, width: '100%', maxWidth: 736, margin: '0 auto' },
  skeletonLine: { height: 12, borderRadius: radius.sm, backgroundColor: tokens.fill },
  skeletonBubble: { alignSelf: 'flex-end', width: '46%', height: 44, borderRadius: radius.lg, backgroundColor: tokens.fill, marginBottom: 8 },
  skeletonBubbleShort: { width: '30%', marginTop: 12 },
  jump: { position: 'absolute', left: '50%', marginLeft: -18, bottom: 'calc(var(--composer-height) + var(--workspace-height, 0px) + 10px)', width: 36, height: 36, borderRadius: '50%', borderWidth: 0, backgroundColor: tokens.input, color: tokens.text, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: elevation.input },
  jumpCount: { position: 'absolute', top: -6, right: -8, minWidth: 18, height: 18, padding: '0 5px', borderRadius: radius.pill, backgroundColor: tokens.primary, color: tokens.primaryForeground, fontSize: '.6875rem', fontWeight: 600, lineHeight: '18px', textAlign: 'center' },
  notice: { display: 'flex', position: 'absolute', top: 'var(--header-height)', right: 16, left: 16, zIndex: 3, alignItems: 'center', justifyContent: 'space-between', gap: 10, margin: 0, padding: '10px 14px', borderRadius: radius.lg, backgroundColor: tokens.surface, boxShadow: `inset 0 0 0 1px ${tokens.border}`, fontSize: '0.8125rem', lineHeight: 1.5, flexShrink: 0 },
  noticeAction: { backgroundColor: 'transparent', color: tokens.text, borderWidth: 0, minHeight: 32, fontSize: '0.8125rem', textDecoration: 'underline' },
  connectionNotice: { position: 'absolute', top: 'var(--header-height)', left: 0, right: 0, zIndex: 3, backgroundColor: tokens.canvas, fontSize: '0.75rem', lineHeight: 1.5, textAlign: 'center', color: tokens.muted, padding: '0 16px 8px', flexShrink: 0 },
  incognito: { position: 'absolute', top: 'calc(var(--header-height) + 10px)', left: '50%', transform: 'translateX(-50%)', zIndex: 3, display: 'flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: radius.pill, backgroundColor: tokens.fill, color: tokens.muted, fontSize: '.75rem' },
  connectionIndicator: { position: 'absolute', top: 'calc(var(--header-height) + 4px)', left: '50%', marginLeft: -7, width: 14, height: 14, zIndex: 3, pointerEvents: 'none' },
  connectionSpinner: { display: 'block', width: '100%', height: '100%', borderRadius: '50%', borderWidth: 2, borderStyle: 'solid', borderColor: tokens.muted, borderTopColor: 'transparent' },
  drawer: { display: 'block', position: 'fixed', inset: 0, padding: 0, margin: 0, borderWidth: 0, backgroundColor: 'transparent', width: '100%', height: '100dvh', maxWidth: '100%', maxHeight: '100%', overflow: 'hidden' },
  drawerBackdrop: { position: 'absolute', inset: 0, width: '100%', height: '100%', padding: 0, borderWidth: 0, backgroundColor: 'rgb(0 0 0 / .28)' },
  drawerContent: { position: 'relative', zIndex: 1, width: 'min(320px, 87vw)', height: '100%', boxShadow: elevation.popover },
  deleteTitle: { fontSize: '1rem', fontWeight: 550, lineHeight: 1.5, overflowWrap: 'anywhere' },
  toasts: { position: 'fixed', top: 'calc(env(safe-area-inset-top) + 72px)', right: 16, left: 16, bottom: 'auto', margin: 0, width: 'auto', height: 'auto', borderWidth: 0, padding: 0, overflow: 'visible', backgroundColor: 'transparent', display: 'grid', justifyItems: 'center', zIndex: 10, pointerEvents: 'none' },
  toast: { gridArea: '1 / 1', transformOrigin: 'top center', display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px 10px 16px', minHeight: 48, width: '100%', maxWidth: 440, boxSizing: 'border-box', backgroundColor: tokens.text, color: tokens.canvas, borderRadius: radius.lg, boxShadow: elevation.popover, pointerEvents: 'none' },
  toastMessage: { flex: 1, fontSize: '0.8125rem', lineHeight: 1.45, overflowWrap: 'anywhere', minWidth: 0, display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 3, overflow: 'hidden' },
  toastIcon: { display: 'flex', flexShrink: 0 },
  toastClose: { backgroundColor: 'transparent', color: 'inherit', borderWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', width: 36, height: 36, flexShrink: 0, pointerEvents: 'auto' },
});
