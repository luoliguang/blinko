import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/trpc';
import { Icon } from '@/components/Common/Iconify/icons';
import { EmptyState, ErrorNotice, fmtTime, AdminSelect, AdminTabProps, useAdminRefresh, Pagination, useLabel } from './adminShared';

type AuditOutput = Awaited<ReturnType<typeof api.operations.audit.query>>;

const actions = [
  { value: '', zh: '全部操作', en: 'All actions' },
  { value: 'account.create', zh: '创建账号', en: 'Create account' },
  { value: 'account.credentials', zh: '修改账号凭据', en: 'Edit credentials' },
  { value: 'account.permissions', zh: '调整权限', en: 'Update permissions' },
  { value: 'account.disable', zh: '停用账号', en: 'Disable account' },
  { value: 'account.enable', zh: '恢复账号', en: 'Enable account' },
  { value: 'account.logout', zh: '强制下线', en: 'Force sign out' },
  { value: 'account.delete', zh: '删除账号', en: 'Delete account' },
  { value: 'note.hide', zh: '隐藏内容', en: 'Hide note' },
  { value: 'note.delete', zh: '删除内容', en: 'Delete note' },
  { value: 'note.restore', zh: '恢复内容', en: 'Restore note' },
  { value: 'note.purge', zh: '永久删除内容', en: 'Purge note' },
  { value: 'risk.mark', zh: '标记风险', en: 'Flag risk' },
  { value: 'risk.resolve', zh: '处理风险', en: 'Resolve risk' },
];

export function AdminAudit({ active, revision }: AdminTabProps) {
  const L = useLabel();
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [data, setData] = useState<AuditOutput | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const requestId = useRef(0);

  const actionLabel = (value: string) => {
    const found = actions.find(item => item.value === value);
    return found ? L(found.zh, found.en) : value;
  };

  const load = useCallback(async () => {
    const current = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const result = await api.operations.audit.query({ page, size, search: search || undefined, action: action || undefined });
      if (current === requestId.current) {
        setData(result);
        setPage(Math.min(page, Math.max(1, Math.ceil(result.total / size))));
      }
    } catch (err: any) {
      if (current === requestId.current) setError(err?.message || L('加载审计记录失败', 'Failed to load audit log'));
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, [page, size, search, action, L]);

  useEffect(() => {
    const timer = setTimeout(() => { if (searchInput.trim() !== search) { setSearch(searchInput.trim()); setPage(1); } }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, search]);

  useAdminRefresh(load, active, revision);

  const toggle = (id: number) => {
    setExpanded(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  return (
    <div className="overflow-hidden rounded-lg border border-divider">
      <div className="flex flex-wrap items-center gap-2 border-b border-divider p-3">
        <div className="relative min-w-[180px] flex-1">
          <Icon icon="tabler:search" width="15" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-default-400" />
          <input className="admin-input !pl-8" value={searchInput} onChange={event => setSearchInput(event.target.value)} placeholder={L('搜索操作对象、原因或类型', 'Search target, reason or action')} />
        </div>
        <AdminSelect label={L('操作类型', 'Action type')} value={action} options={actions.map(item => ({ value: item.value, label: L(item.zh, item.en) }))} onChange={value => { setAction(value); setPage(1); }} />
      </div>

      <ErrorNotice message={error} onRetry={load} />
      {loading && !data ? <EmptyState text={L('正在加载…', 'Loading…')} /> : (
        <div className={`overflow-x-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <table className="w-full min-w-[760px] border-collapse">
            <thead className="bg-default-50/60">
              <tr>
                <th className="admin-th">{L('时间', 'Time')}</th>
                <th className="admin-th">{L('管理员', 'Admin')}</th>
                <th className="admin-th">{L('操作', 'Action')}</th>
                <th className="admin-th">{L('对象', 'Target')}</th>
                <th className="admin-th">{L('原因', 'Reason')}</th>
                <th className="admin-th w-10"></th>
              </tr>
            </thead>
            <tbody>
              {data?.items.map(item => {
                const open = expanded.has(item.id);
                return (
                  <tr key={item.id} className="align-top transition-colors hover:bg-default-50/60">
                    <td className="admin-td whitespace-nowrap text-xs text-default-600">{fmtTime(item.createdAt)}</td>
                    <td className="admin-td whitespace-nowrap text-sm">{item.actorName}</td>
                    <td className="admin-td whitespace-nowrap text-sm">{actionLabel(item.action)}</td>
                    <td className="admin-td max-w-[220px] break-words font-mono text-xs text-default-600">{item.target}</td>
                    <td className="admin-td max-w-[320px] whitespace-pre-wrap break-words text-sm">{item.reason}</td>
                    <td className="admin-td text-right">
                      {item.changes != null && (
                        <button className="text-default-400 hover:text-foreground" onClick={() => toggle(item.id)} aria-label={open ? L('收起变更', 'Hide changes') : L('查看变更', 'Show changes')}>
                          <Icon icon={open ? 'tabler:chevron-up' : 'tabler:chevron-down'} width="16" />
                        </button>
                      )}
                      {open && (
                        <pre className="mt-2 max-w-[280px] overflow-x-auto rounded bg-default-50 p-2 text-left text-[11px] leading-4 text-default-600">{JSON.stringify(item.changes, null, 2)}</pre>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!loading && data?.items.length === 0 && <EmptyState text={L('没有符合条件的审计记录', 'No audit records match these filters')} />}
        </div>
      )}
      {data && <Pagination page={page} size={size} total={data.total} onChange={setPage} disabled={loading} onSizeChange={next => { setSize(next); setPage(1); }} />}
    </div>
  );
}
