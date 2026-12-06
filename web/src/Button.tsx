import type { ComponentProps } from 'react';
import { Button as BaseButton } from '@base-ui/react/button';
import * as stylex from '@stylexjs/stylex';
import { tokens, radius } from './tokens.stylex';

export function Button({ variant = 'secondary', size = 'default', type = 'button', className, ...props }: Omit<ComponentProps<typeof BaseButton>, 'className'> & { className?: string; variant?: 'secondary' | 'primary' | 'danger'; size?: 'default' | 'compact' }) {
  const appearance = stylex.props(styles.button, variant === 'primary' && styles.primary, variant === 'danger' && styles.danger, size === 'compact' && styles.compact);
  return <BaseButton type={type} {...props} className={[appearance.className, className].filter(Boolean).join(' ')} />;
}

const styles = stylex.create({
  button: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 40, padding: '8px 14px', borderWidth: 1, borderStyle: 'solid', borderColor: tokens.controlBorder, borderRadius: radius.md, fontSize: '0.875rem', fontWeight: 500, lineHeight: 1.4, backgroundColor: { default: 'transparent', ':hover': tokens.hover }, color: tokens.text, '@media (pointer: coarse)': { minHeight: 44 } },
  primary: { backgroundColor: { default: tokens.primary, ':hover': tokens.primaryHover }, color: tokens.primaryForeground, borderColor: tokens.primary },
  danger: { backgroundColor: { default: tokens.danger, ':hover': 'color-mix(in srgb, var(--danger) 88%, var(--canvas))' }, color: tokens.canvas, borderColor: tokens.danger },
  compact: { minHeight: 32, padding: '4px 10px', fontSize: '0.8125rem', borderRadius: radius.sm },
});
