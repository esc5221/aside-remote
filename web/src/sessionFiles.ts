// 에이전트는 답변에 세션 폴더 기준 상대경로를 쓰기도 한다: ![샷](.internal/x.jpg), [보고서](artifacts/a.html).
// 브라우저는 이를 현재 페이지(/c/<id>) 기준으로 풀어 404 가 나므로, 그 세션의 파일 API 주소로 바꾼다.
// 절대경로(/Users/.../sessions/...)는 서버의 rewrite_local_paths 가 이미 /api/sessions/... 로 바꿔 보낸다.
const SCHEME = /^[a-z][a-z\d+.-]*:/i;

export function sessionFileUrl(url: string, sessionId: string | undefined) {
  if (!sessionId || !url || SCHEME.test(url) || /^[/#?\\]/.test(url)) return url;
  const [path, suffix = ''] = splitSuffix(url);
  const segments = path.replace(/^(?:\.\/)+/, '').split('/');
  if (!segments.length || segments.some(segment => segment === '..' || segment === '.' || segment === '')) return url;
  return `/api/sessions/${encodeURIComponent(sessionId)}/file/${segments.map(segment => encodeURIComponent(safeDecode(segment))).join('/')}${suffix}`;
}

function splitSuffix(url: string): [string, string?] {
  const index = url.search(/[?#]/);
  return index < 0 ? [url] : [url.slice(0, index), url.slice(index)];
}

function safeDecode(segment: string) {
  try { return decodeURIComponent(segment); } catch { return segment; }
}
