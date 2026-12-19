import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Button, Dropdown, DropdownTrigger, DropdownMenu, DropdownItem } from '@heroui/react';
import { useReducedMotion } from 'framer-motion';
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

export type AdminTabProps = { active: boolean; revision: number; onChanged: () => void };

export function useAdminRefresh(load: () => Promise<void>, active: boolean, revision: number) {
  const last = useRef<{ load: typeof load; revision: number } | null>(null);
  useEffect(() => {
    if (!active || (last.current?.load === load && last.current.revision === revision)) return;
    last.current = { load, revision };
    void load();
  }, [load, active, revision]);
}

export function AdminSelect<T extends string>({ label, value, options, onChange, disabled }: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const reducedMotion = useReducedMotion();
  return (
    <Dropdown placement="bottom-start" disableAnimation={!!reducedMotion} classNames={{ content: 'min-w-[120px] rounded-xl border border-divider bg-content1 p-1 shadow-lg' }}>
      <DropdownTrigger>
        <Button size="sm" variant="bordered" isDisabled={disabled} aria-label={label} className="h-8 min-w-0 gap-2 rounded-lg border border-divider bg-content2 px-2.5 text-sm font-normal text-foreground transition-colors data-[hover=true]:bg-default-100" endContent={<Icon icon="tabler:chevron-down" width="14" className="admin-chevron shrink-0 text-default-500" />}>
          {options.find(option => option.value === value)?.label}
        </Button>
      </DropdownTrigger>
      <DropdownMenu aria-label={label} selectionMode="single" disallowEmptySelection selectedKeys={[`option-${value}`]} onAction={key => {
        const option = options.find(option => `option-${option.value}` === key);
        if (option) onChange(option.value);
      }} itemClasses={{ base: 'rounded-md px-2 py-2 text-foreground data-[hover=true]:bg-default-100 data-[focus=true]:bg-default-100' }}>
        {options.map(option => <DropdownItem key={`option-${option.value}`}>{option.label}</DropdownItem>)}
      </DropdownMenu>
    </Dropdown>
  );
}

export function Pagination({ page, size, total, onChange, onSizeChange, disabled }: { page: number; size: number; total: number; onChange: (page: number) => void; onSizeChange: (size: number) => void; disabled?: boolean }) {
  const L = useLabel();
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider px-3 py-2 text-xs text-default-500">
      <div className="flex items-center gap-3">
        <span>{L(`共 ${total} 条`, `${total} total`)}</span>
        <AdminSelect label={L('每页数量', 'Rows per page')} value={String(size)} options={[10, 20, 50, 100].map(n => ({ value: String(n), label: L(`${n} 条/页`, `${n} / page`) }))} onChange={value => onSizeChange(Number(value))} disabled={disabled} />
      </div>
      <div className="flex items-center gap-2">
        <button className="admin-btn" disabled={disabled || page <= 1} onClick={() => onChange(page - 1)}>{L('上一页', 'Previous')}</button>
        <span className="tabular-nums">{page} / {pages}</span>
        <button className="admin-btn" disabled={disabled || page >= pages} onClick={() => onChange(page + 1)}>{L('下一页', 'Next')}</button>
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
  }, [open]);

  useEffect(() => {
    if (!open || loading) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, loading, onClose]);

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
