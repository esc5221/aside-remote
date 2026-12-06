import * as stylex from '@stylexjs/stylex';

// 색 값은 global.css 의 테마 블록이 정한다. 이름은 claude.ai cds 의 의미 이름을 따른다
// (docs/plans/261206_claude-warm-redesign.html · ~/refs/targets/claude-code-web).
export const tokens = stylex.defineVars({
  canvas: 'var(--canvas)',
  surface: 'var(--surface)',
  sidebar: 'var(--sidebar)',
  input: 'var(--input)',
  bubble: 'var(--bubble)',
  text: 'var(--text)',
  muted: 'var(--muted)',
  faint: 'var(--faint)',
  border: 'var(--border)',
  line: 'var(--line)',
  hover: 'var(--hover)',
  fill: 'var(--fill)',
  danger: 'var(--danger)',
  link: 'var(--link)',
  focus: 'var(--focus)',
  controlBorder: 'var(--control-border)',
  primary: 'var(--primary)',
  primaryForeground: 'var(--primary-foreground)',
  primaryHover: 'var(--primary-hover)',
  mediaWhite: '#ffffff',
  font: '"Wanted Sans Variable", "Wanted Sans", sans-serif',
});

// 둥글기 다섯 단계 + 알약. xs 인라인 코드 · sm 버튼 · md 목록 항목·코드 블록 · lg 말풍선·카드 · xl 입력창·시트
export const radius = stylex.defineVars({
  xs: '4px',
  sm: '6px',
  md: '8px',
  lg: '12px',
  xl: '14px',
  sheet: '16px',
  pill: '999px',
});

// 그림자 두 종류: 입력창(바깥 옅은 그림자 + 안쪽 1px 링), 떠 있는 메뉴·시트.
export const elevation = stylex.defineVars({
  input: 'var(--shadow-input)',
  popover: 'var(--shadow-popover)',
});
