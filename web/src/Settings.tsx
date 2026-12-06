import { useCallback, useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Check, ChevronRight, SlidersHorizontal } from 'lucide-react';
import type { UseChat } from './types';
import { ICON_STROKE, styles as ui } from './ui';
import { Button } from './Button';
import { tokens, radius } from './tokens.stylex';
import { formatRequestError } from './errors';
import { TEXT_SIZES, THEMES, FONT_STORAGE_KEY, applyFont, loadFont, type Theme, type FontOption, type ThemePreview } from './theme';
import { useAutoRefresh } from './useAutoRefresh';
import type { PushNotifications } from './notifications';
import { parseHealth } from './responses';

type Health = ReturnType<typeof parseHealth>;

export function Settings({ chat, onClose, notify, notifications, theme, onThemeChange, textSize, onTextSizeChange, onWorkspace }: { chat: UseChat; onClose: () => void; notify: (text: string, kind?: 'error' | 'success') => void; notifications: PushNotifications; theme: Theme; onThemeChange: (theme: Theme) => void; textSize: number; onTextSizeChange: (size: number) => void; onWorkspace?: () => void }) {
  const [fonts, setFonts] = useState<FontOption[]>([]); const [font, setFont] = useState(loadFont);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/font/list', { signal: controller.signal }).then(response => response.json()).then((data: { fonts: FontOption[] }) => setFonts(data.fonts)).catch(() => {});
    return () => controller.abort();
  }, []);
  function changeFont(id: string) {
    applyFont(id, fonts); setFont(id);
    try { localStorage.setItem(FONT_STORAGE_KEY, id); }
    catch { notify('Font changed, but your browser could not save the preference.', 'error'); }
  }
  const [token, setToken] = useState(''); const [isSaving, setSaving] = useState(false); const [health, setHealth] = useState<Health>(); const [error, setError] = useState('');
  const [browserStatus, setBrowserStatus] = useState<'checking' | 'connected' | 'unavailable'>('checking');
  const [checkedAt, setCheckedAt] = useState<number>();
  const [isChangingToken, setChangingToken] = useState(false);
  const isSignedIn = chat.isReady && chat.isConnected && !chat.authError;
  const refresh = useCallback(async (signal: AbortSignal) => {
    const [healthResult, browserResult] = await Promise.allSettled([
      chat.request('/api/health', { cache: 'no-store', signal }).then(response => response.json()).then(parseHealth),
      chat.request('/api/tabs?refresh=true', { cache: 'no-store', signal }),
    ]);
    if (signal.aborted) return;
    setError('');
    if (healthResult.status === 'fulfilled') setHealth(healthResult.value);
    else { setHealth(undefined); setError('Could not check the connection.'); }
    setBrowserStatus(browserResult.status === 'fulfilled' ? 'connected' : 'unavailable');
    setCheckedAt(Date.now());
    if (browserResult.status === 'rejected') setError(formatRequestError({ message: browserResult.reason instanceof Error ? browserResult.reason.message : undefined }));
  }, [chat.request]);
  useAutoRefresh(refresh, 5_000);
  return <div {...stylex.props(styles.content)}>
    {onWorkspace ? <section><h3 {...stylex.props(styles.heading)}>Aside</h3><button type="button" aria-label="Workspace & preferences" aria-describedby="workspace-description" {...stylex.props(styles.workspace)} onClick={onWorkspace}><SlidersHorizontal size={20} strokeWidth={ICON_STROKE} aria-hidden="true" /><span {...stylex.props(styles.workspaceText)}><strong>Workspace & preferences</strong><span id="workspace-description" {...stylex.props(ui.muted)}>Projects, routines, memory, connections, providers and native preferences</span></span><ChevronRight size={18} strokeWidth={ICON_STROKE} aria-hidden="true" /></button></section> : undefined}
    <section><h3 {...stylex.props(styles.heading)}>Connection</h3>
      <StatusRow label="Bridge" tone={chat.isConnected ? 'ok' : 'warn'} text={chat.isConnected ? 'Connected' : 'Reconnecting…'} />
      <StatusRow label="Aside" tone={health ? health.asideApp ? 'ok' : 'bad' : error ? 'bad' : 'idle'} text={health ? health.asideApp ? 'Running' : 'Not running' : error ? 'Unavailable' : 'Checking…'} />
      <StatusRow label="Browser" tone={browserStatus === 'connected' ? 'ok' : browserStatus === 'unavailable' ? 'bad' : 'idle'} text={browserStatus === 'connected' ? 'Connected' : browserStatus === 'unavailable' ? 'Unavailable' : 'Checking…'} />
      {checkedAt && <p {...stylex.props(ui.muted, styles.checked)}>Last checked {new Date(checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}</p>}
      {error && <p role="alert" {...stylex.props(ui.muted)}>{error}</p>}
      {health && !health.asideApp && <div {...stylex.props(styles.actions)}><Button onClick={async () => { try { await chat.request('/api/aside/launch', { method: 'POST' }); notify('Aside opened.', 'success'); } catch { notify('Could not open Aside.', 'error'); } }}>Open Aside</Button></div>}
    </section>
    <section><h3 {...stylex.props(styles.heading)}>Access token</h3>
      {isSignedIn && !isChangingToken ? <div {...stylex.props(styles.statusRow)}><span {...stylex.props(ui.muted)}>Signed in on this device.</span><button type="button" {...stylex.props(styles.linkButton)} onClick={() => setChangingToken(true)}>Change token</button></div> : <>
      <p id="access-token-help" {...stylex.props(ui.muted)}>Only needed when your connection does not sign you in automatically.</p>
      <form onSubmit={async event => { event.preventDefault(); setSaving(true); try { if (await chat.saveToken(token)) { setToken(''); setChangingToken(false); } } finally { setSaving(false); } }}><input {...stylex.props(ui.field)} type="password" value={token} autoComplete="off" aria-label="Access token" aria-describedby="access-token-help" placeholder="Paste your access token" onChange={event => setToken(event.target.value)} /><Button type="submit" variant="primary" {...stylex.props(styles.save)} disabled={isSaving || !token.trim()}>{isSaving ? 'Connecting…' : 'Connect'}</Button></form></>}
    </section>
    <section><h3 {...stylex.props(styles.heading)}>Notifications</h3>
      <div {...stylex.props(styles.statusRow)}><span>Response notifications</span><span {...stylex.props(ui.muted)}>{notifications.status === 'enabled' ? 'Enabled' : notifications.status === 'checking' ? 'Checking…' : notifications.status === 'denied' ? 'Blocked' : notifications.status === 'unavailable' ? 'Unavailable' : 'Off'}</span></div>
      <p {...stylex.props(ui.muted)}>{notifications.unavailableReason || (notifications.status === 'denied' ? 'Allow notifications for Aside in your device settings.' : 'Get notified when a response finishes while you are away from the app. Tap a notification to open its conversation.')}</p>
      {notifications.status !== 'unavailable' && notifications.status !== 'denied' && <Button disabled={notifications.isUpdating || notifications.status === 'checking' || !chat.isReady || !!chat.authError} onClick={() => { void (notifications.status === 'enabled' ? notifications.disable() : notifications.enable()); }}>{notifications.isUpdating ? 'Updating…' : notifications.status === 'enabled' ? 'Turn off notifications' : 'Enable notifications'}</Button>}
    </section>
    <section><h3 {...stylex.props(styles.heading)}>Appearance</h3>
      <div role="radiogroup" aria-label="Theme" {...stylex.props(styles.themeGrid)}>{THEMES.map(option => <button key={option.id} type="button" role="radio" aria-checked={theme === option.id} onClick={() => onThemeChange(option.id)} {...stylex.props(styles.themeOption, theme === option.id && styles.themeOptionOn)}>
        <ThemeCard preview={option.preview} split={option.split} /><span {...stylex.props(styles.themeLabel)}>{option.label}</span>{theme === option.id && <Check aria-hidden="true" size={16} strokeWidth={ICON_STROKE} {...stylex.props(styles.themeCheck)} />}</button>)}</div>
      <div {...stylex.props(styles.statusRow)}><label htmlFor="text-size">Text size</label><select id="text-size" value={textSize} onChange={event => onTextSizeChange(Number(event.target.value))} {...stylex.props(styles.textSize)}>{TEXT_SIZES.map(size => <option key={size} value={size}>{size}%</option>)}</select></div>
      <div {...stylex.props(styles.statusRow)}><label htmlFor="body-font">Response font</label><select id="body-font" value={font} disabled={!fonts.length} onChange={event => changeFont(event.target.value)} {...stylex.props(styles.textSize)}>{(fonts.length ? fonts : [{ id: font, label: 'Wanted Sans' }]).map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select></div>
      <p {...stylex.props(ui.muted, styles.hint)}>For more control, override the CSS variables in ~/.aside-remote/theme.css on the Mac running the bridge. It applies to every device; see "Themes" in the README.</p></section>
  </div>;
}

function StatusRow({ label, tone, text }: { label: string; tone: 'ok' | 'warn' | 'bad' | 'idle'; text: string }) {
  return <div {...stylex.props(styles.statusRow)}><span>{label}</span><span {...stylex.props(styles.statusValue)}><span aria-hidden="true" {...stylex.props(styles.dot, tone === 'ok' && styles.dotOk, tone === 'warn' && styles.dotWarn, tone === 'bad' && styles.dotBad)} />{text}</span></div>;
}

// 테마 견본: 말풍선 · 답변 줄 · 입력창을 작게 그린다. System 은 반은 라이트, 반은 다크.
function ThemeCard({ preview, split }: { preview: ThemePreview; split?: ThemePreview }) {
  const half = (colors: ThemePreview, side?: 'left' | 'right') => <span key={side ?? 'full'} style={{ backgroundColor: colors.canvas, clipPath: side === 'left' ? 'inset(0 50% 0 0)' : side === 'right' ? 'inset(0 0 0 50%)' : undefined }} {...stylex.props(styles.previewLayer)}>
    <span style={{ backgroundColor: colors.bubble }} {...stylex.props(styles.previewBubble)} />
    <span style={{ backgroundColor: colors.text }} {...stylex.props(styles.previewLine)} />
    <span style={{ backgroundColor: colors.text, width: '45%' }} {...stylex.props(styles.previewLine)} />
    <span style={{ backgroundColor: colors.input, boxShadow: `inset 0 0 0 1px ${colors.ring}` }} {...stylex.props(styles.previewInput)} />
  </span>;
  return <span aria-hidden="true" {...stylex.props(styles.preview)}>{split ? [half(preview, 'left'), half(split, 'right')] : half(preview)}</span>;
}

const styles = stylex.create({
  content: { display: 'flex', flexDirection: 'column', gap: 24 },
  heading: { fontSize: '0.75rem', fontWeight: 520, color: tokens.muted, margin: '0 0 8px' },
  statusRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 44, paddingTop: 6, paddingBottom: 6, borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: tokens.border, fontSize: '0.875rem', overflowWrap: 'anywhere' },
  check: { color: tokens.primary },
  textSize: { minHeight: 40, maxWidth: '100%', borderWidth: 0, padding: '0 8px', borderRadius: radius.md, backgroundColor: tokens.surface, color: tokens.text },
  actions: { display: 'flex', gap: 8, marginTop: 16 },
  save: { width: '100%', marginTop: 12 },
  themeGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(140px, 100%), 1fr))', gap: 10, marginBottom: 10 },
  themeOption: { position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 8, padding: 6, borderRadius: radius.lg, borderWidth: 0, boxShadow: { default: `inset 0 0 0 1px ${tokens.line}` }, backgroundColor: 'transparent', color: tokens.text, fontSize: '0.8125rem', textAlign: 'left' },
  themeOptionOn: { boxShadow: `inset 0 0 0 2px ${tokens.text}` },
  themeLabel: { padding: '0 4px 2px' },
  themeCheck: { position: 'absolute', right: 10, bottom: 8, flexShrink: 0 },
  preview: { position: 'relative', display: 'block', height: 64, borderRadius: radius.md, overflow: 'hidden', boxShadow: `inset 0 0 0 1px ${tokens.border}` },
  previewLayer: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', gap: 4, padding: 8 },
  previewBubble: { alignSelf: 'flex-end', width: '42%', height: 10, borderRadius: 4 },
  previewLine: { width: '70%', height: 3, borderRadius: 2, opacity: .55 },
  previewInput: { marginTop: 'auto', height: 12, borderRadius: 5 },
  statusValue: { display: 'inline-flex', alignItems: 'center', gap: 8, color: tokens.muted },
  dot: { width: 8, height: 8, borderRadius: '50%', backgroundColor: 'var(--status-off)', flexShrink: 0 },
  dotOk: { backgroundColor: 'var(--status-ok)' },
  dotWarn: { backgroundColor: 'var(--status-warn)' },
  dotBad: { backgroundColor: tokens.danger },
  checked: { fontSize: '0.75rem', margin: '8px 0 0' },
  linkButton: { borderWidth: 0, padding: '6px 0', backgroundColor: 'transparent', color: tokens.link, fontSize: '0.875rem', minHeight: 32 },
  workspace: { display: 'flex', alignItems: 'center', gap: 12, width: '100%', minHeight: 64, padding: '10px 12px', borderWidth: 1, borderStyle: 'solid', borderColor: tokens.border, borderRadius: radius.lg, backgroundColor: { default: tokens.surface, ':hover': tokens.hover }, color: tokens.text, textAlign: 'left' },
  workspaceText: { display: 'flex', flex: 1, minWidth: 0, flexDirection: 'column', gap: 2, overflowWrap: 'anywhere' },
  hint: { fontSize: '0.8125rem', margin: '10px 0 0' },
});
