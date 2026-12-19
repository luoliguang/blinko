import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/trpc';
import { RootStore } from '@/store';
import { ToastPlugin } from '@/store/module/Toast/Toast';
import { ConfirmDialog, EmptyState, ErrorNotice, fmtTime, AdminSelect, AdminTabProps, useAdminRefresh, Pagination, StatusDot, useLabel } from './adminShared';

type RisksOutput = Awaited<ReturnType<typeof api.operations.risks.query>>;
type RiskItem = RisksOutput['items'][number];

const kinds = [
  { value: '', zh: '全部类型', en: 'All types' },
  { value: 'requests', zh: '频繁请求', en: 'Request flood' },
  { value: 'registration', zh: '异常注册限流', en: 'Registration throttling' },
  { value: 'registration_conflict', zh: '重复注册尝试', en: 'Duplicate registration' },
  { value: 'publication', zh: '异常发布', en: 'Publishing abuse' },
  { value: 'comment', zh: '频繁评论', en: 'Comment flood' },
  { value: 'manual', zh: '人工标记', en: 'Manual flag' },
];

export function AdminRisks({ active, revision, onChanged, onViewUser }: AdminTabProps & { onViewUser: (id: number) => void }) {
  const L = useLabel();
  const toast = RootStore.Get(ToastPlugin);
  const [resolved, setResolved] = useState(false);
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [data, setData] = useState<RisksOutput | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [resolving, setResolving] = useState<RiskItem | null>(null);
  const requestId = useRef(0);

  const kindLabel = (value: string) => {
    const found = kinds.find(item => item.value === value);
    return found ? L(found.zh, found.en) : value;
  };

  const load = useCallback(async () => {
    const current = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const result = await api.operations.risks.query({ page, size, resolved, kind: kind || undefined });
      if (current === requestId.current) {
        setData(result);
        setPage(Math.min(page, Math.max(1, Math.ceil(result.total / size))));
      }
    } catch (err: any) {
      if (current === requestId.current) setError(err?.message || L('加载风险事件失败', 'Failed to load risk events'));
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, [page, size, resolved, kind, L]);

  useAdminRefresh(load, active, revision);

  return (
    <div className="overflow-hidden rounded-lg border border-divider">
      <div className="flex flex-wrap items-center gap-2 border-b border-divider p-3">
        <div className="flex rounded-md border border-divider p-0.5">
          <button className={`rounded px-2.5 py-1 text-xs transition-colors ${!resolved ? 'bg-default-100 font-medium text-foreground' : 'text-default-500 hover:text-foreground'}`} onClick={() => { setResolved(false); setPage(1); }}>{L('待处理', 'Open')}</button>
          <button className={`rounded px-2.5 py-1 text-xs transition-colors ${resolved ? 'bg-default-100 font-medium text-foreground' : 'text-default-500 hover:text-foreground'}`} onClick={() => { setResolved(true); setPage(1); }}>{L('已处理', 'Resolved')}</button>
        </div>
        <AdminSelect label={L('事件类型', 'Event type')} value={kind} options={kinds.map(item => ({ value: item.value, label: L(item.zh, item.en) }))} onChange={value => { setKind(value); setPage(1); }} />
      </div>

      <ErrorNotice message={error} onRetry={load} />
      {loading && !data ? <EmptyState text={L('正在加载…', 'Loading…')} /> : (
        <div className={`overflow-x-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <table className="w-full min-w-[780px] border-collapse">
            <thead className="bg-default-50/60">
              <tr>
                <th className="admin-th">{L('类型', 'Type')}</th>
                <th className="admin-th">{L('涉及账号', 'Account')}</th>
                <th className="admin-th">{L('发生次数', 'Occurrences')}</th>
                <th className="admin-th">{L('首次记录', 'First seen')}</th>
                <th className="admin-th">{L('详情与处理', 'Details')}</th>
                <th className="admin-th text-right">{L('操作', 'Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {data?.items.map(item => (
                <tr key={item.id} className="align-top transition-colors hover:bg-default-50/60">
                  <td className="admin-td whitespace-nowrap">
                    <StatusDot tone={item.kind === 'manual' || item.kind === 'publication' ? 'warning' : 'danger'} label={kindLabel(item.kind)} />
                    <div className="mt-1 text-[11px] text-default-400">#{item.id}</div>
                  </td>
                  <td className="admin-td whitespace-nowrap">
                    {item.accountId ? (
                      <>
                        <button className="text-sm text-primary hover:underline" onClick={() => onViewUser(item.accountId!)}>{item.accountName || `#${item.accountId}`}</button>
                        <div className="text-[11px] text-default-400">#{item.accountId}</div>
                      </>
                    ) : <span className="text-xs text-default-500">{L('匿名请求', 'Anonymous')}</span>}
                  </td>
                  <td className="admin-td tabular-nums">{item.occurrences}</td>
                  <td className="admin-td whitespace-nowrap text-xs text-default-600">{fmtTime(item.createdAt)}</td>
                  <td className="admin-td min-w-[180px] max-w-[360px] text-xs leading-5 text-default-600">
                    {item.detail && <div className="whitespace-pre-wrap break-words text-foreground">{item.detail}</div>}
                    {item.resolvedAt ? (
                      <div className="mt-1 text-default-500">
                        {fmtTime(item.resolvedAt)} · {item.resolverName || `#${item.resolvedBy}`}
                        {item.resolution && <div className="mt-0.5 whitespace-pre-wrap break-words">{item.resolution}</div>}
                      </div>
                    ) : !item.detail && <span className="text-default-400">—</span>}
                  </td>
                  <td className="admin-td whitespace-nowrap text-right">
                    {!item.resolvedAt
                      ? <button className="admin-btn" onClick={() => setResolving(item)}>{L('处理', 'Resolve')}</button>
                      : <span className="text-xs text-default-400">{L('已处理', 'Resolved')}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && data?.items.length === 0 && <EmptyState text={resolved ? L('没有已处理的风险事件', 'No resolved risk events') : L('当前没有待处理的风险事件', 'No open risk events')} />}
        </div>
      )}
      {data && <Pagination page={page} size={size} total={data.total} onChange={setPage} disabled={loading} onSizeChange={next => { setSize(next); setPage(1); }} />}

      <ConfirmDialog
        open={!!resolving}
        title={L('处理风险事件', 'Resolve risk event')}
        description={resolving ? L(`${kindLabel(resolving.kind)} · ${resolving.occurrences} 次`, `${kindLabel(resolving.kind)} · ${resolving.occurrences} occurrence(s)`) : undefined}
        confirmLabel={L('确认处理', 'Resolve')}
        onClose={() => setResolving(null)}
        onConfirm={async reason => {
          if (!resolving) return;
          await api.operations.resolve.mutate({ id: resolving.id, reason });
          toast.success(L('风险事件已处理', 'Risk event resolved'));
          onChanged();
          await load();
        }}
      />
    </div>
  );
}
