import assert from 'node:assert/strict'
import test from 'node:test'

import { sessionFileUrl } from '../../web/src/sessionFiles.ts'

test('session-relative paths resolve to the session file API', () => {
  assert.equal(sessionFileUrl('.internal/via-dec24.jpg', 'abc'), '/api/sessions/abc/file/.internal/via-dec24.jpg')
  assert.equal(sessionFileUrl('./tmp/x.png', 'abc'), '/api/sessions/abc/file/tmp/x.png')
  assert.equal(sessionFileUrl('artifacts/%EC%82%AC%EC%A7%84 1.png#top', 'abc'), '/api/sessions/abc/file/artifacts/%EC%82%AC%EC%A7%84%201.png#top')
})

test('absolute, external and unsafe urls stay unchanged', () => {
  for (const url of ['https://a.com/x.png', 'data:image/png;base64,AA', '/api/media/1.jpg', '#note', 'mailto:a@b.c', '../secret.txt', 'a/../b.png', '', 'file:///x.png']) {
    assert.equal(sessionFileUrl(url, 'abc'), url)
  }
  assert.equal(sessionFileUrl('.internal/x.jpg', undefined), '.internal/x.jpg')
})
