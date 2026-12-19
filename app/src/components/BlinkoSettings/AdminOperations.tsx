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
  const [focusUserId, setFocusUserId] = useState<number | null>(null);
  const [contentAccountId, setContentAccountId] = useState<number | null>(null);

  const tabs: { key: Tab; zh: string; en: string; icon: string }[] = [
    { key: 'users', zh: '用户管理', en: 'Users', icon: 'tabler:users' },
    { key: 'content', zh: '内容治理', en: 'Content', icon: 'tabler:file-text' },
    { key: 'risks', zh: '风险事件', en: 'Risk events', icon: 'tabler:alert-triangle' },
    { key: 'audit', zh: '操作审计', en: 'Audit log', icon: 'tabler:history' },
  ];

  const openUser = (id: number) => {
    setContentAccountId(null);
    setFocusUserId(id);
    setTab('users');
  };

  const openContent = (accountId: number) => {
    setContentAccountId(accountId);
    setTab('content');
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
            onClick={() => setTab(item.key)}
          >
            <Icon icon={item.icon} width="15" />
            {L(item.zh, item.en)}
          </button>
        ))}
      </div>

      {tab === 'users' && (
        <AdminUsers
          focusAccountId={focusUserId}
          onConsumeFocus={() => setFocusUserId(null)}
          onViewContent={openContent}
        />
      )}
      {tab === 'content' && (
        <AdminContent
          accountId={contentAccountId}
          onClearAccount={() => setContentAccountId(null)}
          onViewUser={openUser}
        />
      )}
      {tab === 'risks' && <AdminRisks onViewUser={openUser} />}
      {tab === 'audit' && <AdminAudit />}
    </CollapsibleCard>
  );
}
