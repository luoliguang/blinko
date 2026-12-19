import { ReactNode, useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/Common/Iconify/icons';

export const fmtTime = (value?: string | Date | null) => value ? dayjs(value).format('YYYY-MM-DD HH:mm') : '—';

export function useLabel() {
  const { i18n } = useTranslation();
  const language = i18n.language;
  return useCallback((zh: string, en: string) => language?.toLowerCase().startsWith('zh') ? zh : en, [language]);
}

export function Pagination({ page, size, total, onChange }: { page: number; size: number; total: number; onChange: (page: number) => void }) {
  const L = useLabel();
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2 text-xs text-default-500">
      <span>{L(`共 ${total} 条`, `${total} total`)}</span>
      <div className="flex items-center gap-2">
        <button className="admin-btn" disabled={page <= 1} onClick={() => onChange(page - 1)}>{L('上一页', 'Previous')}</button>
        <span className="tabular-nums">{page} / {pages}</span>
        <button className="admin-btn" disabled={page >= pages} onClick={() => onChange(page + 1)}>{L('下一页', 'Next')}</button>
      </div>
    </div>
  );
}

export function EmptyState({ text }: { text: string }) {
  return <div className="py-12 text-center text-sm text-default-500">{text}</div>;
}

export function ErrorNotice({ message, onRetry }: { message?: string; onRetry?: () => void }) {
  if (!message) return null;
  const L = useLabel();
  return (
    <div role="alert" className="flex items-center justify-between gap-3 border-b border-danger/20 bg-danger/5 px-4 py-2 text-sm text-danger">
      <span>{message}</span>
      {onRetry && <button className="admin-btn" onClick={onRetry}>{L('重试', 'Retry')}</button>}
    </div>
  );
}

export function StatusDot({ tone, label }: { tone: 'success' | 'warning' | 'danger' | 'default' | 'primary'; label: string }) {
  const colors = {
    success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger', default: 'bg-default-400', primary: 'bg-primary',
  };
  return <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs"><span className={`h-1.5 w-1.5 rounded-full ${colors[tone]}`} />{label}</span>;
}

export function ConfirmDialog({
  open, title, description, confirmLabel, danger, requireConfirmation, onConfirm, onClose,
}: {
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  requireConfirmation?: string;
  onConfirm: (reason: string, confirmation: string) => Promise<void>;
  onClose: () => void;
}) {
  const L = useLabel();
  const [reason, setReason] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setReason('');
    setConfirmation('');
    setError('');
    setLoading(false);
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !loading) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  const submit = async () => {
    if (!reason.trim()) {
      setError(L('请填写原因，便于后续审计', 'A reason is required for the audit log'));
      return;
    }
    if (requireConfirmation !== undefined && confirmation !== requireConfirmation) {
      setError(L(`请输入 ${requireConfirmation} 以确认`, `Type ${requireConfirmation} to confirm`));
      return;
    }
    setLoading(true);
    setError('');
    try {
      await onConfirm(reason.trim(), confirmation);
      onClose();
    } catch (err: any) {
      setError(err?.message || L('操作失败', 'Operation failed'));
    } finally {
      setLoading(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/45 p-4" onMouseDown={event => { if (event.target === event.currentTarget && !loading) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-md rounded-xl border border-divider bg-content1 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-divider px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">{title}</h3>
            {description && <div className="mt-1 text-xs leading-5 text-default-500">{description}</div>}
          </div>
          <button className="text-default-400 hover:text-foreground" disabled={loading} onClick={onClose} aria-label={L('关闭', 'Close')}>
            <Icon icon="tabler:x" width="18" />
          </button>
        </div>
        <div className="space-y-3 px-4 py-4">
          <label className="block space-y-1.5 text-xs text-default-600">
            <span>{L('操作原因', 'Reason')}</span>
            <textarea autoFocus rows={3} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} className="admin-input resize-none" placeholder={L('说明本次操作的依据，将写入审计记录', 'Explain the decision; stored in the audit log')} />
          </label>
          {requireConfirmation !== undefined && (
            <label className="block space-y-1.5 text-xs text-default-600">
              <span>{L(`输入 ${requireConfirmation} 确认`, `Type ${requireConfirmation} to confirm`)}</span>
              <input value={confirmation} onChange={event => setConfirmation(event.target.value)} className="admin-input" autoComplete="off" />
            </label>
          )}
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-divider px-4 py-3">
          <button className="admin-btn" disabled={loading} onClick={onClose}>{L('取消', 'Cancel')}</button>
          <button className={`admin-btn ${danger ? 'admin-btn-danger' : 'admin-btn-primary'}`} disabled={loading} onClick={submit}>
            {loading ? L('处理中…', 'Working…') : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
