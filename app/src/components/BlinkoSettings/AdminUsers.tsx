import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '@/lib/trpc';
import { RootStore } from '@/store';
import { UserStore } from '@/store/user';
import { ToastPlugin } from '@/store/module/Toast/Toast';
import { Icon } from '@/components/Common/Iconify/icons';
import { ConfirmDialog, EmptyState, ErrorNotice, fmtTime, Pagination, StatusDot, useLabel } from './adminShared';

type AccountsOutput = Awaited<ReturnType<typeof api.operations.accounts.query>>;
type AccountItem = AccountsOutput['items'][number];
type AccountDetail = Awaited<ReturnType<typeof api.operations.accountDetail.query>>;
type AccountQuery = {
  search: string;
  status: 'all' | 'active' | 'disabled' | 'deleted';
  role?: 'user' | 'superadmin';
  sort: 'createdAt' | 'lastActiveAt' | 'name' | 'notes';
  direction: 'asc' | 'desc';
  page: number;
  size: number;
};
type AccountAction = 'disable' | 'enable' | 'logout' | 'delete';

const sourceLabel = (source: string, L: (zh: string, en: string) => string) => ({
  web: L('网页注册', 'Web'), app: L('客户端', 'App'), api: L('接口创建', 'API'), admin: L('管理员创建', 'Admin'), setup: L('初始化', 'Setup'),
}[source] ?? (source === 'unknown' ? L('未记录', 'Unknown') : source));

function UserFormDialog({ open, account, onClose, onSaved }: {
  open: boolean;
  account?: { id: number; name: string; nickname: string; loginType?: string };
  onClose: () => void;
  onSaved: () => void;
}) {
  const L = useLabel();
  const toast = RootStore.Get(ToastPlugin);
  const [name, setName] = useState('');
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(account?.name ?? '');
    setNickname(account?.nickname ?? '');
    setPassword('');
    setReason('');
    setError('');
    setLoading(false);
  }, [open, account]);

  if (!open) return null;

  const submit = async () => {
    if (!account && (!name.trim() || !password)) {
      setError(L('请填写用户名和初始密码', 'Username and initial password are required'));
      return;
    }
    if (!reason.trim()) {
      setError(L('请填写操作原因', 'A reason is required'));
      return;
    }
    setLoading(true);
    setError('');
    try {
      await api.users.upsertUserByAdmin.mutate({
        id: account?.id,
        name: account?.loginType === 'oauth' ? undefined : name.trim() || undefined,
        nickname: nickname.trim() || undefined,
        password: password || undefined,
        reason: reason.trim(),
      });
      toast.success(account ? L('账号资料已更新', 'Account updated') : L('账号已创建', 'Account created'));
      onSaved();
      onClose();
    } catch (err: any) {
      setError(err?.message || L('保存失败', 'Save failed'));
    } finally {
      setLoading(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/45 p-4" onMouseDown={event => { if (event.target === event.currentTarget && !loading) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={account ? L('编辑账号', 'Edit account') : L('创建账号', 'Create account')} className="w-full max-w-md rounded-xl border border-divider bg-content1 shadow-xl">
        <div className="flex items-center justify-between border-b border-divider px-4 py-3">
          <h3 className="text-sm font-semibold">{account ? L('编辑账号', 'Edit account') : L('创建账号', 'Create account')}</h3>
          <button className="text-default-400 hover:text-foreground" disabled={loading} onClick={onClose} aria-label={L('关闭', 'Close')}><Icon icon="tabler:x" width="18" /></button>
        </div>
        <div className="space-y-3 px-4 py-4">
          <label className="block space-y-1.5 text-xs text-default-600">
            <span>{L('用户名', 'Username')}</span>
            <input className="admin-input" value={name} disabled={account?.loginType === 'oauth'} onChange={event => setName(event.target.value)} autoComplete="off" />
          </label>
          <label className="block space-y-1.5 text-xs text-default-600">
            <span>{L('昵称', 'Nickname')}</span>
            <input className="admin-input" value={nickname} onChange={event => setNickname(event.target.value)} autoComplete="off" />
          </label>
          <label className="block space-y-1.5 text-xs text-default-600">
            <span>{account ? L('重置密码（留空则不修改）', 'New password (leave blank to keep)') : L('初始密码', 'Initial password')}</span>
            <input className="admin-input" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" />
            {account && <span className="block text-[11px] text-default-400">{L('修改密码后会清除该账号的 API 令牌并强制下线。', 'Changing the password clears API tokens and signs the account out everywhere.')}</span>}
          </label>
          <label className="block space-y-1.5 text-xs text-default-600">
            <span>{L('操作原因', 'Reason')}</span>
            <textarea rows={2} maxLength={500} className="admin-input resize-none" value={reason} onChange={event => setReason(event.target.value)} placeholder={L('将写入审计记录', 'Stored in the audit log')} />
          </label>
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-divider px-4 py-3">
          <button className="admin-btn" disabled={loading} onClick={onClose}>{L('取消', 'Cancel')}</button>
          <button className="admin-btn admin-btn-primary" disabled={loading} onClick={submit}>{loading ? L('保存中…', 'Saving…') : L('保存', 'Save')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 px-3 py-2.5">
      <dt className="text-[11px] text-default-500">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-foreground">{children}</dd>
    </div>
  );
}

function AccountDetailView({ id, onBack, onRefreshList, onViewContent }: { id: number; onBack: () => void; onRefreshList: () => void; onViewContent: (accountId: number) => void }) {
  const L = useLabel();
  const toast = RootStore.Get(ToastPlugin);
  const [detail, setDetail] = useState<AccountDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [role, setRole] = useState<'user' | 'superadmin'>('user');
  const [canPublish, setCanPublish] = useState(true);
  const [canComment, setCanComment] = useState(true);
  const [canUseAi, setCanUseAi] = useState(true);
  const [permissionReason, setPermissionReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [dialog, setDialog] = useState<{ title: string; description?: string; confirmLabel: string; danger?: boolean; confirmation?: string; run: (reason: string, confirmation: string) => Promise<unknown> } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await api.operations.accountDetail.query({ id });
      setDetail(result);
      setRole(result.role as 'user' | 'superadmin');
      setCanPublish(result.canPublish);
      setCanComment(result.canComment);
      setCanUseAi(result.canUseAi);
    } catch (err: any) {
      setError(err?.message || L('加载账号详情失败', 'Failed to load account'));
    } finally {
      setLoading(false);
    }
  }, [id, L]);

  useEffect(() => { load(); }, [load]);

  const refresh = async () => {
    await load();
    onRefreshList();
  };

  const savePermissions = async () => {
    if (!permissionReason.trim()) {
      toast.error(L('请填写权限调整原因', 'Enter a reason for the permission change'));
      return;
    }
    setSaving(true);
    try {
      await api.operations.changeAccount.mutate({ id, action: 'permissions', role, canPublish, canComment, canUseAi, reason: permissionReason.trim() });
      toast.success(L('权限已保存，现有会话已注销', 'Permissions saved; sessions were reset'));
      setPermissionReason('');
      await refresh();
    } catch (err: any) {
      toast.error(err?.message || L('保存失败', 'Save failed'));
    } finally {
      setSaving(false);
    }
  };

  const openAccountAction = (action: AccountAction) => {
    if (!detail) return;
    const config: Record<AccountAction, { title: string; description: string; confirmLabel: string; danger?: boolean; confirmation?: string }> = {
      logout: {
        title: L('强制下线', 'Force sign out'), description: L('该账号的所有登录会话与 API 令牌将立即失效。', 'All sessions and API tokens for this account are invalidated immediately.'),
        confirmLabel: L('强制下线', 'Sign out'),
      },
      disable: {
        title: L('停用账号', 'Disable account'), description: L('停用后无法登录、发布、评论或使用 AI，公开内容同时隐藏。', 'The account cannot sign in, publish, comment or use AI. Public content is hidden.'),
        confirmLabel: L('停用账号', 'Disable'),
      },
      enable: {
        title: L('恢复账号', 'Enable account'), description: L('恢复登录和相关权限，公开内容可见性按当前审核状态生效。', 'Restores sign-in and capabilities. Public content follows its moderation state.'),
        confirmLabel: L('恢复账号', 'Enable'),
      },
      delete: {
        title: L('删除账号', 'Delete account'), description: L('账号将被停用并标记为已删除，公开内容立即下线；数据保留用于审计与恢复。', 'The account is disabled and marked deleted; public content goes offline. Data is retained for audit and recovery.'),
        confirmLabel: L('删除账号', 'Delete'), danger: true, confirmation: detail.name,
      },
    };
    const selected = config[action];
    setDialog({
      ...selected,
      run: (reason, confirmation) => api.operations.changeAccount.mutate({ id, action, reason, confirmation }),
    });
  };

  const markRisk = () => {
    setDialog({
      title: L('标记账号风险', 'Flag account risk'),
      description: L('生成一条待处理的风险事件，供后续人工核查。', 'Creates an open risk event for manual follow-up.'),
      confirmLabel: L('标记风险', 'Flag risk'),
      run: reason => api.operations.mark.mutate({ id, reason }),
    });
  };

  if (loading && !detail) {
    return <div className="px-4 py-12 text-center text-sm text-default-500">{L('正在加载…', 'Loading…')}</div>;
  }
  if (error && !detail) {
    return <><ErrorNotice message={error} onRetry={load} /><div className="p-4"><button className="admin-btn" onClick={onBack}>{L('返回列表', 'Back')}</button></div></>;
  }
  if (!detail) return null;

  const deleted = !!detail.deletedAt;
  const disabled = !!detail.disabledAt;
  const isSelf = String(RootStore.Get(UserStore).id) === String(id);
  const status = deleted
    ? <StatusDot tone="danger" label={L('已删除', 'Deleted')} />
    : disabled ? <StatusDot tone="warning" label={L('已停用', 'Disabled')} /> : <StatusDot tone="success" label={L('正常', 'Active')} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <button className="admin-btn" onClick={onBack} aria-label={L('返回用户列表', 'Back to users')}><Icon icon="tabler:arrow-left" width="16" /></button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-base font-semibold">{detail.nickname || detail.name}</h3>
              <span className="text-xs text-default-400">@{detail.name} · #{detail.id}</span>
              {status}
              {detail.role === 'superadmin' && <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary">{L('超级管理员', 'Super admin')}</span>}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!deleted && <button className="admin-btn" onClick={() => setEditOpen(true)}><Icon icon="tabler:pencil" width="14" />{L('编辑资料', 'Edit')}</button>}
          {!deleted && <button className="admin-btn" onClick={markRisk}><Icon icon="tabler:flag" width="14" />{L('标记风险', 'Flag risk')}</button>}
        </div>
      </div>

      <dl className="grid grid-cols-1 overflow-hidden rounded-lg border border-divider sm:grid-cols-2 lg:grid-cols-4">
        <Field label={L('注册时间', 'Registered')}>{fmtTime(detail.createdAt)}</Field>
        <Field label={L('注册来源', 'Source')}>{sourceLabel(detail.registrationSource, L)}</Field>
        <Field label={L('首次登录', 'First sign-in')}>{fmtTime(detail.firstLoginAt)}</Field>
        <Field label={L('最近登录', 'Last sign-in')}>{fmtTime(detail.lastLoginAt)}</Field>
        <Field label={L('最后活跃', 'Last active')}>{fmtTime(detail.lastActiveAt)}</Field>
        <Field label={L('笔记总数', 'Notes')}>{detail._count.notes}</Field>
        <Field label={L('登录方式', 'Auth method')}>{detail.loginType || 'password'}</Field>
        <Field label={L('待处理风险', 'Open risks')}>{detail.riskEvents.open} / {detail.riskEvents.total}</Field>
      </dl>

      <section className="overflow-hidden rounded-lg border border-divider">
        <div className="flex items-center justify-between gap-3 border-b border-divider px-4 py-2.5">
          <div>
            <h4 className="text-sm font-medium">{L('公开内容', 'Public content')}</h4>
            <p className="text-xs text-default-500">{L('仅统计该用户主动公开的笔记，不包含私人笔记正文。', 'Counts shared notes only. Private note bodies are never exposed.')}</p>
          </div>
          <button className="admin-btn" onClick={() => onViewContent(id)}>{L('查看公开笔记', 'View public notes')}</button>
        </div>
        <div className="grid grid-cols-3 divide-x divide-divider text-center">
          <div className="py-2.5"><div className="text-lg font-semibold tabular-nums">{detail.publicNotes.visible}</div><div className="text-xs text-default-500">{L('正常展示', 'Visible')}</div></div>
          <div className="py-2.5"><div className="text-lg font-semibold tabular-nums">{detail.publicNotes.hidden}</div><div className="text-xs text-default-500">{L('已隐藏', 'Hidden')}</div></div>
          <div className="py-2.5"><div className="text-lg font-semibold tabular-nums">{detail.publicNotes.deleted}</div><div className="text-xs text-default-500">{L('已删除', 'Deleted')}</div></div>
        </div>
      </section>

      {!deleted ? isSelf ? (
        <div className="rounded-lg border border-divider px-4 py-3 text-sm text-default-500">{L('当前登录管理员账号请在“基本信息”中维护，不能在此调整权限或停用。', 'Manage the signed-in admin account in Basic settings. It cannot be changed or disabled here.')}</div>
      ) : (
        <>
          <section className="rounded-lg border border-divider">
            <div className="border-b border-divider px-4 py-2.5">
              <h4 className="text-sm font-medium">{L('角色与权限', 'Role and capabilities')}</h4>
              <p className="text-xs text-default-500">{L('权限在服务端校验，保存后立即生效并注销该账号的现有会话。', 'Permissions are enforced server-side. Saving applies immediately and resets active sessions.')}</p>
            </div>
            <div className="space-y-4 px-4 py-3">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <label className="flex items-center gap-2 text-sm">
                  <span className="text-default-500">{L('角色', 'Role')}</span>
                  <select className="admin-input !w-auto" value={role} onChange={event => setRole(event.target.value as 'user' | 'superadmin')}>
                    <option value="user">{L('普通用户', 'User')}</option>
                    <option value="superadmin">{L('超级管理员', 'Super admin')}</option>
                  </select>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={canPublish} onChange={event => setCanPublish(event.target.checked)} />{L('发布内容', 'Publish')}</label>
                <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={canComment} onChange={event => setCanComment(event.target.checked)} />{L('发表评论', 'Comment')}</label>
                <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={canUseAi} onChange={event => setCanUseAi(event.target.checked)} />{L('使用 AI', 'Use AI')}</label>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <label className="flex-1 space-y-1 text-xs text-default-600">
                  <span>{L('调整原因', 'Reason')}</span>
                  <input className="admin-input" maxLength={500} value={permissionReason} onChange={event => setPermissionReason(event.target.value)} placeholder={L('例如：运营角色调整', 'e.g. operations role change')} />
                </label>
                <button className="admin-btn admin-btn-primary" disabled={saving || !permissionReason.trim()} onClick={savePermissions}>{saving ? L('保存中…', 'Saving…') : L('保存权限', 'Save permissions')}</button>
              </div>
            </div>
          </section>

          <section className="rounded-lg border border-divider">
            <div className="border-b border-divider px-4 py-2.5">
              <h4 className="text-sm font-medium">{L('账号操作', 'Account actions')}</h4>
              <p className="text-xs text-default-500">{L('停用、解封、强制下线与删除均立即失效现有会话。', 'Disable, enable, sign-out and delete take effect for existing sessions immediately.')}</p>
            </div>
            <div className="flex flex-wrap gap-2 px-4 py-3">
              <button className="admin-btn" onClick={() => openAccountAction('logout')}><Icon icon="tabler:logout" width="14" />{L('强制下线', 'Force sign out')}</button>
              {disabled
                ? <button className="admin-btn" onClick={() => openAccountAction('enable')}><Icon icon="tabler:lock-open" width="14" />{L('解封账号', 'Enable account')}</button>
                : <button className="admin-btn" onClick={() => openAccountAction('disable')}><Icon icon="tabler:ban" width="14" />{L('停用账号', 'Disable account')}</button>}
              {detail.role !== 'superadmin' && <button className="admin-btn admin-btn-danger" onClick={() => openAccountAction('delete')}><Icon icon="tabler:trash" width="14" />{L('删除账号', 'Delete account')}</button>}
            </div>
          </section>
        </>
      ) : (
        <div className="rounded-lg border border-divider px-4 py-3 text-sm text-default-500">{L('已删除账号仅保留审计查询，不允许继续调整权限或恢复登录。', 'Deleted accounts are read-only in the console and cannot sign in.')}</div>
      )}

      <UserFormDialog open={editOpen} account={{ id: detail.id, name: detail.name, nickname: detail.nickname, loginType: detail.loginType }} onClose={() => setEditOpen(false)} onSaved={refresh} />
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
          await dialog.run(reason, confirmation);
          toast.success(L('操作已完成', 'Operation completed'));
          await refresh();
        }}
      />
    </div>
  );
}

export function AdminUsers({ focusAccountId, onConsumeFocus, onViewContent }: { focusAccountId?: number | null; onConsumeFocus: () => void; onViewContent: (accountId: number) => void }) {
  const L = useLabel();
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState<AccountQuery>({ search: '', status: 'all', sort: 'createdAt', direction: 'desc', page: 1, size: 20 });
  const [data, setData] = useState<AccountsOutput | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async (next: AccountQuery) => {
    const current = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const result = await api.operations.accounts.query(next);
      if (current === requestId.current) setData(result);
    } catch (err: any) {
      if (current === requestId.current) setError(err?.message || L('加载用户失败', 'Failed to load users'));
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, [L]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(prev => ({ ...prev, search: searchInput.trim(), page: 1 }));
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => { if (!selectedId) load(query); }, [query, selectedId, load]);

  useEffect(() => {
    if (focusAccountId) {
      setSelectedId(focusAccountId);
      onConsumeFocus();
    }
  }, [focusAccountId]);

  if (selectedId) {
    return <AccountDetailView id={selectedId} onBack={() => setSelectedId(null)} onRefreshList={() => load(query)} onViewContent={onViewContent} />;
  }

  const updateQuery = (patch: Partial<AccountQuery>) => setQuery(prev => ({ ...prev, ...patch, page: patch.page ?? 1 }));

  return (
    <div className="overflow-hidden rounded-lg border border-divider">
      <div className="flex flex-wrap items-center gap-2 border-b border-divider p-3">
        <div className="relative min-w-[200px] flex-1">
          <Icon icon="tabler:search" width="15" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-default-400" />
          <input className="admin-input !pl-8" value={searchInput} onChange={event => setSearchInput(event.target.value)} placeholder={L('搜索用户名、昵称或 ID', 'Search name, nickname or ID')} />
        </div>
        <select className="admin-input !w-auto" value={query.status} onChange={event => updateQuery({ status: event.target.value as AccountQuery['status'] })} aria-label={L('账号状态', 'Status')}>
          <option value="all">{L('全部状态', 'All statuses')}</option>
          <option value="active">{L('正常', 'Active')}</option>
          <option value="disabled">{L('已停用', 'Disabled')}</option>
          <option value="deleted">{L('已删除', 'Deleted')}</option>
        </select>
        <select className="admin-input !w-auto" value={query.role || ''} onChange={event => updateQuery({ role: (event.target.value || undefined) as AccountQuery['role'] })} aria-label={L('角色', 'Role')}>
          <option value="">{L('全部角色', 'All roles')}</option>
          <option value="user">{L('普通用户', 'User')}</option>
          <option value="superadmin">{L('超级管理员', 'Super admin')}</option>
        </select>
        <select className="admin-input !w-auto" value={query.sort} onChange={event => updateQuery({ sort: event.target.value as AccountQuery['sort'] })} aria-label={L('排序字段', 'Sort by')}>
          <option value="createdAt">{L('注册时间', 'Registered')}</option>
          <option value="lastActiveAt">{L('最后活跃', 'Last active')}</option>
          <option value="notes">{L('笔记数量', 'Notes')}</option>
          <option value="name">{L('用户名', 'Username')}</option>
        </select>
        <button className="admin-btn" onClick={() => updateQuery({ direction: query.direction === 'desc' ? 'asc' : 'desc' })} aria-label={L('切换排序方向', 'Toggle direction')}>
          <Icon icon={query.direction === 'desc' ? 'tabler:sort-descending' : 'tabler:sort-ascending'} width="15" />
        </button>
        <button className="admin-btn admin-btn-primary" onClick={() => setCreateOpen(true)}><Icon icon="tabler:user-plus" width="15" />{L('创建账号', 'Create account')}</button>
      </div>

      <ErrorNotice message={error} onRetry={() => load(query)} />
      {loading && !data ? <EmptyState text={L('正在加载…', 'Loading…')} /> : (
        <div className={`overflow-x-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <table className="w-full min-w-[690px] border-collapse">
            <thead className="bg-default-50/60">
              <tr>
                <th className="admin-th">{L('用户', 'User')}</th>
                <th className="admin-th">{L('状态', 'Status')}</th>
                <th className="admin-th">{L('注册时间', 'Registered')}</th>
                <th className="admin-th">{L('来源', 'Source')}</th>
                <th className="admin-th">{L('最后活跃', 'Last active')}</th>
                <th className="admin-th text-right">{L('笔记', 'Notes')}</th>
                <th className="admin-th"></th>
              </tr>
            </thead>
            <tbody>
              {data?.items.map(item => {
                const deleted = !!item.deletedAt;
                return (
                  <tr key={item.id} className="transition-colors hover:bg-default-50">
                    <td className="admin-td">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-default-100 text-xs font-medium uppercase text-default-600">{(item.nickname || item.name || '?').slice(0, 1)}</span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="max-w-[160px] truncate font-medium">{item.nickname || item.name}</span>
                            {item.role === 'superadmin' && <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">{L('管理员', 'Admin')}</span>}
                          </div>
                          <div className="text-xs text-default-400">@{item.name} · #{item.id}</div>
                        </div>
                      </div>
                    </td>
                    <td className="admin-td">{deleted ? <StatusDot tone="danger" label={L('已删除', 'Deleted')} /> : item.disabledAt ? <StatusDot tone="warning" label={L('已停用', 'Disabled')} /> : <StatusDot tone="success" label={L('正常', 'Active')} />}</td>
                    <td className="admin-td whitespace-nowrap text-xs text-default-600">{fmtTime(item.createdAt)}</td>
                    <td className="admin-td whitespace-nowrap text-xs text-default-600">{sourceLabel(item.registrationSource, L)}</td>
                    <td className="admin-td whitespace-nowrap text-xs text-default-600">{fmtTime(item.lastActiveAt)}</td>
                    <td className="admin-td text-right tabular-nums">{item._count.notes}</td>
                    <td className="admin-td text-right"><button className="admin-btn" onClick={() => setSelectedId(item.id)}>{L('详情', 'Details')}</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!loading && data?.items.length === 0 && <EmptyState text={L('没有符合条件的账号', 'No accounts match these filters')} />}
        </div>
      )}
      {data && <Pagination page={query.page} size={query.size} total={data.total} onChange={page => setQuery(prev => ({ ...prev, page }))} />}

      <UserFormDialog open={createOpen} onClose={() => setCreateOpen(false)} onSaved={() => load(query)} />
    </div>
  );
}
