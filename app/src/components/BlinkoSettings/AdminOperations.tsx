import { useState } from 'react';
import { CollapsibleCard } from '../Common/CollapsibleCard';
import { Icon } from '@/components/Common/Iconify/icons';
import { useLabel } from './adminShared';
import { AdminUsers } from './AdminUsers';
import { AdminContent } from './AdminContent';
import { AdminRisks } from './AdminRisks';
import { AdminAudit } from './AdminAudit';

type Tab = 'users' | 'content' | 'risks' | 'audit';

export function AdminOperations() {
  const L = useLabel();
  const [tab, setTab] = useState<Tab>('users');
  const [visited, setVisited] = useState<Set<Tab>>(new Set(['users']));
  const [revisions, setRevisions] = useState<Record<Tab, number>>({ users: 0, content: 0, risks: 0, audit: 0 });
  const [focusUserId, setFocusUserId] = useState<number | null>(null);
  const [contentAccountId, setContentAccountId] = useState<number | null>(null);

  const tabs: { key: Tab; zh: string; en: string; icon: string }[] = [
    { key: 'users', zh: '用户管理', en: 'Users', icon: 'tabler:users' },
    { key: 'content', zh: '内容治理', en: 'Content', icon: 'tabler:file-text' },
    { key: 'risks', zh: '风险事件', en: 'Risk events', icon: 'tabler:alert-triangle' },
    { key: 'audit', zh: '操作审计', en: 'Audit log', icon: 'tabler:history' },
  ];

  const selectTab = (next: Tab) => {
    setVisited(prev => prev.has(next) ? prev : new Set([...prev, next]));
    setTab(next);
  };

  const tabProps = (key: Tab) => ({
    active: tab === key,
    revision: revisions[key],
    onChanged: () => setRevisions(prev => ({
      users: prev.users + Number(key !== 'users'),
      content: prev.content + Number(key !== 'content'),
      risks: prev.risks + Number(key !== 'risks'),
      audit: prev.audit + Number(key !== 'audit'),
    })),
  });

  const openUser = (id: number) => {
    setContentAccountId(null);
    setFocusUserId(id);
    selectTab('users');
  };

  const openContent = (accountId: number) => {
    setContentAccountId(accountId);
    selectTab('content');
  };

  return (
    <CollapsibleCard icon="tabler:shield-check" title={L('用户与内容管理', 'Users & content')}>
      <div className="mb-3 flex flex-wrap gap-1 border-b border-divider" role="tablist" aria-label={L('运营管理', 'Operations')}>
        {tabs.map(item => (
          <button
            key={item.key}
            role="tab"
            aria-selected={tab === item.key}
            className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors ${tab === item.key ? 'border-primary font-medium text-foreground' : 'border-transparent text-default-500 hover:text-foreground'}`}
            onClick={() => selectTab(item.key)}
          >
            <Icon icon={item.icon} width="15" />
            {L(item.zh, item.en)}
          </button>
        ))}
        <button className="admin-btn ml-auto self-center" onClick={() => setRevisions(prev => ({ ...prev, [tab]: prev[tab] + 1 }))} aria-label={L('刷新当前列表', 'Refresh current list')}>
          <Icon icon="tabler:refresh" width="15" />{L('刷新', 'Refresh')}
        </button>
      </div>

      {visited.has('users') && <div hidden={tab !== 'users'} role="tabpanel">
        <AdminUsers
          {...tabProps('users')}
          focusAccountId={focusUserId}
          onConsumeFocus={() => setFocusUserId(null)}
          onViewContent={openContent}
        />
      </div>}
      {visited.has('content') && <div hidden={tab !== 'content'} role="tabpanel">
        <AdminContent
          {...tabProps('content')}
          key={contentAccountId ?? 'all'}
          accountId={contentAccountId}
          onClearAccount={() => setContentAccountId(null)}
          onViewUser={openUser}
        />
      </div>}
      {visited.has('risks') && <div hidden={tab !== 'risks'} role="tabpanel"><AdminRisks {...tabProps('risks')} onViewUser={openUser} /></div>}
      {visited.has('audit') && <div hidden={tab !== 'audit'} role="tabpanel"><AdminAudit {...tabProps('audit')} /></div>}
    </CollapsibleCard>
  );
}
