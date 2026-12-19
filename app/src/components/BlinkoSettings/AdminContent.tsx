import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/trpc';
import { RootStore } from '@/store';
import { ToastPlugin } from '@/store/module/Toast/Toast';
import { Icon } from '@/components/Common/Iconify/icons';
import { ConfirmDialog, EmptyState, ErrorNotice, fmtTime, AdminTabProps, useAdminRefresh, Pagination, StatusDot, useLabel } from './adminShared';

type NotesOutput = Awaited<ReturnType<typeof api.operations.notes.query>>;
type NoteItem = NotesOutput['items'][number];
type NoteState = 'visible' | 'hidden' | 'deleted';
type NoteAction = 'hide' | 'delete' | 'restore' | 'purge';

const stateOptions: { value: NoteState; zh: string; en: string }[] = [
  { value: 'visible', zh: '正常展示', en: 'Visible' },
  { value: 'hidden', zh: '已隐藏', en: 'Hidden' },
  { value: 'deleted', zh: '已删除', en: 'Deleted' },
];

export function AdminContent({ active, revision, onChanged, accountId, onClearAccount, onViewUser }: AdminTabProps & { accountId?: number | null; onClearAccount: () => void; onViewUser: (id: number) => void }) {
  const L = useLabel();
  const toast = RootStore.Get(ToastPlugin);
  const [state, setState] = useState<NoteState>('visible');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [data, setData] = useState<NotesOutput | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [dialog, setDialog] = useState<{ action: NoteAction; ids: number[]; title: string; description: string; confirmLabel: string; danger?: boolean; confirmation?: string } | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const current = ++requestId.current;
    setLoading(true);
    setError('');
    setSelected(new Set());
    try {
      const result = await api.operations.notes.query({ page, size, state, accountId: accountId ?? undefined, search: search || undefined });
      if (current !== requestId.current) return;
      setData(result);
      setPage(Math.min(page, Math.max(1, Math.ceil(result.total / size))));
      setSelected(new Set());
    } catch (err: any) {
      if (current === requestId.current) setError(err?.message || L('加载公开内容失败', 'Failed to load public notes'));
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, [page, size, state, accountId, search, L]);

  useEffect(() => {
    const timer = setTimeout(() => { if (searchInput.trim() !== search) { setSearch(searchInput.trim()); setPage(1); } }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, search]);

  useAdminRefresh(load, active, revision);

  const openAction = (action: NoteAction, ids: number[], currentState: NoteState) => {
    const count = ids.length;
    const config: Record<NoteAction, { title: string; description: string; confirmLabel: string; danger?: boolean; confirmation?: string }> = {
      hide: {
        title: L(`隐藏 ${count} 条公开笔记`, `Hide ${count} public note(s)`),
        description: L('笔记将从公开页面和分享链接下线，作者仍可在自己的笔记中看到。', 'Notes are removed from public pages and share links. The author keeps private access.'),
        confirmLabel: L('隐藏', 'Hide'),
      },
      delete: {
        title: L(`删除 ${count} 条公开笔记`, `Delete ${count} public note(s)`),
        description: L('采用软删除，内容立即下线，可在“已删除”中恢复。', 'Soft delete: content goes offline immediately and can be restored from Deleted.'),
        confirmLabel: L('删除', 'Delete'), danger: true,
      },
      restore: {
        title: L(`恢复 ${count} 条公开笔记`, `Restore ${count} public note(s)`),
        description: L('恢复后笔记会重新公开显示，请确认内容符合社区规范。', 'Restored notes become public again. Confirm they comply with policy.'),
        confirmLabel: L('恢复', 'Restore'),
      },
      purge: {
        title: L(`永久删除 ${count} 条笔记`, `Permanently delete ${count} note(s)`),
        description: L('笔记正文、评论及相关引用将被彻底移除，无法恢复。', 'Note bodies, comments and references are removed permanently. This cannot be undone.'),
        confirmLabel: L('永久删除', 'Delete permanently'), danger: true, confirmation: `DELETE ${count}`,
      },
    };
    setDialog({ action, ids, ...config[action] });
  };

  const toggleSelect = (id: number) => {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const toggleExpanded = (id: number) => {
    setExpanded(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const items = data?.items ?? [];
  const allSelected = items.length > 0 && items.every(item => selected.has(item.id));
  const selectedIds = [...selected];

  return (
    <div className="overflow-hidden rounded-lg border border-divider">
      <div className="flex flex-wrap items-center gap-2 border-b border-divider p-3">
        <div className="flex rounded-md border border-divider p-0.5">
          {stateOptions.map(option => (
            <button
              key={option.value}
              className={`rounded px-2.5 py-1 text-xs transition-colors ${state === option.value ? 'bg-default-100 font-medium text-foreground' : 'text-default-500 hover:text-foreground'}`}
              onClick={() => { setState(option.value); setPage(1); setSelected(new Set()); }}
            >
              {L(option.zh, option.en)}
            </button>
          ))}
        </div>
        <div className="relative min-w-[180px] flex-1">
          <Icon icon="tabler:search" width="15" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-default-400" />
          <input className="admin-input !pl-8" value={searchInput} onChange={event => setSearchInput(event.target.value)} placeholder={L('搜索正文或作者', 'Search content or author')} />
        </div>
        {accountId && (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-default-100 px-2 py-1 text-xs text-default-600">
            {L(`账号 #${accountId} 的公开笔记`, `Public notes of account #${accountId}`)}
            <button onClick={onClearAccount} aria-label={L('清除账号筛选', 'Clear account filter')}><Icon icon="tabler:x" width="13" /></button>
          </span>
        )}
      </div>

      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-divider bg-primary/5 px-3 py-2">
          <span className="mr-1 text-xs text-default-600">{L(`已选择 ${selectedIds.length} 条`, `${selectedIds.length} selected`)}</span>
          {state === 'visible' && <><button className="admin-btn" disabled={loading || !!error} onClick={() => openAction('hide', selectedIds, state)}>{L('批量隐藏', 'Hide')}</button><button className="admin-btn admin-btn-danger" disabled={loading || !!error} onClick={() => openAction('delete', selectedIds, state)}>{L('批量删除', 'Delete')}</button></>}
          {state === 'hidden' && <><button className="admin-btn" disabled={loading || !!error} onClick={() => openAction('restore', selectedIds, state)}>{L('批量恢复', 'Restore')}</button><button className="admin-btn admin-btn-danger" disabled={loading || !!error} onClick={() => openAction('delete', selectedIds, state)}>{L('批量删除', 'Delete')}</button></>}
          {state === 'deleted' && <><button className="admin-btn" disabled={loading || !!error} onClick={() => openAction('restore', selectedIds, state)}>{L('批量恢复', 'Restore')}</button><button className="admin-btn admin-btn-danger" disabled={loading || !!error} onClick={() => openAction('purge', selectedIds, state)}>{L('批量永久删除', 'Delete permanently')}</button></>}
          <button className="admin-btn !border-transparent !bg-transparent" onClick={() => setSelected(new Set())}>{L('取消选择', 'Clear')}</button>
        </div>
      )}

      <ErrorNotice message={error} onRetry={load} />
      {loading && !data ? <EmptyState text={L('正在加载…', 'Loading…')} /> : (
        <div className={`overflow-x-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <table className="w-full min-w-[860px] border-collapse">
            <thead className="bg-default-50/60">
              <tr>
                <th className="admin-th w-8">
                  <input type="checkbox" disabled={loading || !!error} checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(items.map(item => item.id)))} aria-label={L('全选本页', 'Select page')} />
                </th>
                <th className="admin-th">{L('公开笔记', 'Public note')}</th>
                <th className="admin-th">{L('作者', 'Author')}</th>
                <th className="admin-th">{L('发布时间', 'Published')}</th>
                <th className="admin-th">{L('状态', 'State')}</th>
                <th className="admin-th text-right">{L('操作', 'Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item: NoteItem) => {
                const isOpen = expanded.has(item.id);
                return (
                  <tr key={item.id} className="align-top transition-colors hover:bg-default-50/60">
                    <td className="admin-td"><input type="checkbox" disabled={loading || !!error} checked={selected.has(item.id)} onChange={() => toggleSelect(item.id)} aria-label={L(`选择笔记 #${item.id}`, `Select note #${item.id}`)} /></td>
                    <td className="admin-td min-w-[320px] max-w-[520px]">
                      <div className={`whitespace-pre-wrap break-words text-sm leading-6 text-foreground ${isOpen ? '' : 'line-clamp-3'}`}>{item.content || L('（无正文）', '(Empty)')}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-default-400">
                        <span>#{item.id}</span>
                        {item.content.length > 220 && <button className="text-primary hover:underline" onClick={() => toggleExpanded(item.id)}>{isOpen ? L('收起', 'Collapse') : L('展开全文', 'Expand')}</button>}
                      </div>
                    </td>
                    <td className="admin-td whitespace-nowrap">
                      <button className="text-sm text-primary hover:underline disabled:text-default-500 disabled:no-underline" disabled={!item.account} onClick={() => item.account && onViewUser(item.account.id)}>{item.account?.name ?? L('未知作者', 'Unknown author')}</button>
                      <div className="text-[11px] text-default-400">#{item.account?.id ?? '—'}</div>
                    </td>
                    <td className="admin-td whitespace-nowrap text-xs text-default-600">{fmtTime(item.createdAt)}</td>
                    <td className="admin-td">
                      {item.moderationState === 'visible' && <StatusDot tone="success" label={L('正常展示', 'Visible')} />}
                      {item.moderationState === 'hidden' && <StatusDot tone="warning" label={L('已隐藏', 'Hidden')} />}
                      {item.moderationState === 'deleted' && <StatusDot tone="danger" label={L('已删除', 'Deleted')} />}
                    </td>
                    <td className="admin-td whitespace-nowrap text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {state === 'visible' && <><button className="admin-btn" disabled={loading || !!error} onClick={() => openAction('hide', [item.id], state)}>{L('隐藏', 'Hide')}</button><button className="admin-btn admin-btn-danger" disabled={loading || !!error} onClick={() => openAction('delete', [item.id], state)}>{L('删除', 'Delete')}</button></>}
                        {state === 'hidden' && <><button className="admin-btn" disabled={loading || !!error} onClick={() => openAction('restore', [item.id], state)}>{L('恢复', 'Restore')}</button><button className="admin-btn admin-btn-danger" disabled={loading || !!error} onClick={() => openAction('delete', [item.id], state)}>{L('删除', 'Delete')}</button></>}
                        {state === 'deleted' && <><button className="admin-btn" disabled={loading || !!error} onClick={() => openAction('restore', [item.id], state)}>{L('恢复', 'Restore')}</button><button className="admin-btn admin-btn-danger" disabled={loading || !!error} onClick={() => openAction('purge', [item.id], state)}>{L('永久删除', 'Delete permanently')}</button></>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!loading && items.length === 0 && <EmptyState text={L('当前分类下没有公开笔记', 'No public notes in this view')} />}
        </div>
      )}
      {data && <Pagination page={page} size={size} total={data.total} onChange={setPage} disabled={loading} onSizeChange={next => { setSize(next); setPage(1); }} />}

      <ConfirmDialog
        open={!!dialog}
        title={dialog?.title || ''}
        description={dialog?.description}
        confirmLabel={dialog?.confirmLabel || ''}
        danger={dialog?.danger}
        requireConfirmation={dialog?.confirmation}
        onClose={() => setDialog(null)}
        onConfirm={async (reason, confirmation) => {
          if (!dialog) return;
          await api.operations.moderate.mutate({ ids: dialog.ids, state, action: dialog.action, reason, confirmation });
          toast.success(L('内容处理已完成', 'Moderation action completed'));
          onChanged();
          await load();
        }}
      />
    </div>
  );
}
