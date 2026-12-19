import Editor from '../Common/Editor';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/trpc';
import { UserStore } from '@/store/user';
import { PromisePageState, PromiseState } from '@/store/standard/PromiseState';
import { type Comment } from '@shared/lib/types';
import { Icon } from '@/components/Common/Iconify/icons';
import { Button, Tooltip, Chip, Image } from '@heroui/react';
import { BlinkoStore } from '@/store/blinkoStore';
import { Note } from '@shared/lib/types';
import { RootStore } from '@/store';
import dayjs from '@/lib/dayjs';
import { useTranslation } from 'react-i18next';
import { useIsIOS } from '@/lib/hooks';
import { DialogStore } from '@/store/module/Dialog';
import { observer } from 'mobx-react-lite';
import { ScrollArea } from '../Common/ScrollArea';
import { MarkdownRender } from '../Common/MarkdownRender';
import { AnimatePresence, motion } from 'framer-motion';
import Avatar from "boring-avatars";
import { HubStore } from '@/store/hubStore';
import axios from 'axios';
import i18n from '@/lib/i18n';
import { Spinner } from '@heroui/react';
import { ToastPlugin } from '@/store/module/Toast/Toast';
import { BlinkoItem } from '.';
import { useNavigate } from 'react-router-dom';
import { getBlinkoEndpoint } from '@/lib/blinkoEndpoint';
import { FallbackImage } from '../Common/FallbackImage';
export type AvatarAccount = { image?: string; nickname?: string; name?: string; id?: any | number; };

export const UserAvatar = observer(({ account, guestName, isAuthor, blinkoItem, withoutName, size = 20 }: {
  account?: AvatarAccount;
  guestName?: string;
  isAuthor?: boolean;
  blinkoItem?: BlinkoItem;
  withoutName?: boolean;
  size?: number;
}) => {
  const { t } = useTranslation();
  const displayName = account ? (account.nickname || account.name) : (guestName || '');
  return (
    <div className="flex items-center gap-2">
      {account ? (
        <>
          {account.image ? (
            <FallbackImage src={blinkoItem?.originURL ? (blinkoItem.originURL + account.image) : getBlinkoEndpoint(account.image)} radius="full" alt="" width={size} height={size} />
          ) : (
            <Avatar
              size={size}
              name={displayName}
              variant="beam"
            />
          )}
          {!withoutName && <span className="text-sm font-medium">{displayName}</span>}
          {isAuthor && blinkoItem && String(account.id) === String(blinkoItem.accountId) && (
            <Chip size="sm" color="warning" variant="flat">{t('author')}</Chip>
          )}
        </>
      ) : (
        <>
          <Avatar
            size={size}
            name={displayName}
            variant="beam"
          />
          {!withoutName && <span className="text-sm font-medium">{displayName}</span>}
        </>
      )}
    </div>
  );
});

// Recursive Comment Component for nested rendering
const NestedComment = observer(({
  comment,
  blinkoItem,
  depth = 0,
  Store
}: {
  comment: Comment['items'][0],
  blinkoItem: BlinkoItem,
  depth?: number,
  Store: any
}) => {
  const { t } = useTranslation();
  const user = RootStore.Get(UserStore);
  const maxDepth = 5; // Limit nesting depth to prevent UI issues
  const isHighlighted = Store.highlightCommentId != null && comment.id === Store.highlightCommentId;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isHighlighted && ref.current) {
      ref.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [isHighlighted]);

  return (
    <div
      ref={ref}
      key={comment.id}
      className={`mb-2 border-divider p-2 rounded-2xl bg-background transition-colors duration-1000 ${depth > 0 ? 'ml-6' : ''} ${isHighlighted ? 'ring-2 ring-primary bg-primary/10' : ''}`}
      style={{ marginLeft: `${Math.min(depth * 24, maxDepth * 24)}px` }}
    >
      <div className="flex items-center justify-between">
        <UserAvatar
          account={comment.account || undefined}
          guestName={comment.guestName || undefined}
          isAuthor={true}
          blinkoItem={blinkoItem}
        />
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="light"
            isIconOnly
            onPress={() => Store.handleReply(comment.id, comment.account?.nickname || comment.account?.name || comment.guestName || '')}
          >
            <Icon icon="akar-icons:comment" width="16" height="16" />
          </Button>
          {(user.id === comment.note?.account?.id || user.id === comment.account?.id) && !blinkoItem.originURL && (
            <Button
              size="sm"
              variant="light"
              color="danger"
              isIconOnly
              onPress={() => Store.handleDelete.call(comment.id)}
            >
              <Icon icon="akar-icons:trash" width="16" height="16" />
            </Button>
          )}
        </div>
      </div>
      <div className="p-2 -mt-2">
        <MarkdownRender content={comment.content} />
        <div className="text-xs text-desc mt-1 flex items-center gap-2">
          <span>{dayjs(comment.createdAt).fromNow()}</span>
          {Store.safeUA(comment?.guestUA ?? '') && (
            <>
              <span>·</span>
              <span>{t('from')} {Store.safeUA(comment?.guestUA ?? '')}</span>
            </>
          )}
        </div>
      </div>

      {/* Render nested replies recursively */}
      {comment.replies && comment.replies.length > 0 && (
        <div className="mt-2">
          {comment.replies.map((reply) => (
            <NestedComment
              key={reply.id}
              comment={reply}
              blinkoItem={blinkoItem}
              depth={depth + 1}
              Store={Store}
            />
          ))}
        </div>
      )}
    </div>
  );
});

export const CommentDialog = observer(({ blinkoItem, highlightCommentId }: { blinkoItem: BlinkoItem, highlightCommentId?: number }) => {
  const { t } = useTranslation();
  const blinko = RootStore.Get(BlinkoStore);
  const navigate = useNavigate();
  const [content, setContent] = useState('');
  const user = RootStore.Get(UserStore);
  const hubStore = RootStore.Get(HubStore);

  const Store = RootStore.Local(() => ({
    highlightCommentId: highlightCommentId ?? null as number | null,
    reply: {
      id: null as number | null,
      name: ''
    },
    commentList: new PromisePageState({
      function: async ({ page, size }) => {
        if (blinkoItem.originURL) {
          const res = await axios.post(blinkoItem.originURL + '/api/v1/comment/list', {
            noteId: blinkoItem.id,
            page,
            size,
            orderBy: 'desc'
          })
          return res.data.items
        }

        const res = await api.comments.list.query({
          noteId: blinkoItem.id!,
          page,
          size,
          orderBy: 'desc'
        })
        return res.items
      }
    }),
    handleReply: (commentId: number, commentName: string) => {
      Store.reply = {
        id: commentId,
        name: commentName
      }
    },
    handleSendComment: new PromiseState({
      function: async ({ content }: { content: string }) => {
        if (!content.trim()) return;
        const params: any = {
          content,
          noteId: blinkoItem.id
        }
        if (Store.reply.id) {
          params.parentId = Store.reply.id
        }

        if (blinkoItem.originURL) {
          await axios.post(blinkoItem.originURL + '/api/v1/comment/create', {
            ...params,
            guestName: user.userInfo.value?.nickName ?? user.userInfo.value?.name
          });
        } else {
          await api.comments.create.mutate(params);
        }

        await Store.commentList.resetAndCall({});
        setContent('');
        blinko.updateTicker++
      }
    }),
    handleDelete: new PromiseState({
      function: async (commentId: number) => {
        if (blinkoItem.originURL) {
          await axios.post(blinkoItem.originURL + '/api/v1/comment/delete', {
            id: commentId
          });
        } else {
          await api.comments.delete.mutate({ id: commentId });
        }
        await Store.commentList.resetAndCall({});
        blinko.updateTicker++
      }
    }),
    safeUA: (ua: string) => {
      try {
        const _ua = JSON.parse(ua)
        return _ua.os.name + ' ' + _ua.browser.name
      } catch (error) {
        return ""
      }
    }
  }));

  useEffect(() => {
    Store.commentList.resetAndCall({});
  }, []);

  useEffect(() => {
    if (Store.highlightCommentId == null) return;
    const timer = setTimeout(() => {
      Store.highlightCommentId = null;
    }, 3000);
    return () => clearTimeout(timer);
  }, [Store.highlightCommentId]);

  return (
    <div>
      {/* Note summary header — helps locate which note this comment belongs to */}
      {blinkoItem.content && !blinkoItem.originURL && (
        <div className="flex items-center gap-2 mb-3 p-2 rounded-lg bg-background">
          <div className="flex-1 min-w-0 text-sm text-desc line-clamp-2">
            {blinkoItem.content}
          </div>
          <Button
            size="sm"
            variant="flat"
            color="primary"
            className="shrink-0"
            startContent={<Icon icon="tabler:external-link" width="14" height="14" />}
            onPress={() => {
              RootStore.Get(DialogStore).close();
              navigate(`/detail?id=${blinkoItem.id}`);
            }}
          >
            {t('view-original')}
          </Button>
        </div>
      )}

      {/* Comment List */}
      {Store.commentList.isEmpty ? (
        <div className="text-center text-gray-500 py-4">{t('no-comments-yet')}</div>
      ) : (
        <ScrollArea className="md:max-h-[550px] max-h-[400px] overflow-y-auto -mt-4" onBottom={async () => {
          await Store.commentList.callNextPage({});
        }}>
          {Store.commentList.value?.map((comment: Comment['items'][0]) => (
            <NestedComment
              key={comment.id}
              comment={comment}
              blinkoItem={blinkoItem}
              depth={0}
              Store={Store}
            />
          ))}
        </ScrollArea>
      )}

      {/* Reply UI */}
      <AnimatePresence>
        {Store.reply.id && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="flex items-center justify-between mt-3 p-2 bg-background rounded-lg"
          >
            <div className="text-sm text-yellow-500 font-bold">
              {t('reply-to')} <span>@{Store.reply.name}</span>
            </div>
            <Icon
              icon="material-symbols:close"
              className="cursor-pointer text-default-400 hover:text-default-500"
              width="18"
              onClick={() => Store.reply = { id: null, name: '' }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Editor */}
      <div className="pt-3">
        {!blinkoItem.originURL && !user.isLogin ? (
          <div className="flex items-center justify-between gap-3 rounded-md border border-divider px-3 py-2.5">
            <span className="text-sm text-default-500">{t('login-to-comment')}</span>
            <Button size="sm" color="primary" onPress={() => navigate('/signin')}>{t('sign-in')}</Button>
          </div>
        ) : (
          <Editor
            mode='comment'
            content={content}
            onChange={setContent}
            onSend={async ({ content }) => {
              await Store.handleSendComment.call({ content })
            }}
            isSendLoading={Store.handleSendComment.loading.value}
            originFiles={[]}
            originReference={[]}
            hiddenToolbar
          />
        )}
      </div>
    </div>
  );
});

export const SimpleCommentList = observer(({ blinkoItem }: { blinkoItem: BlinkoItem }) => {
  const { t } = useTranslation();
  const commentList = blinkoItem.comments;

  if (!commentList || commentList?.length === 0) {
    return <div className="text-center text-gray-500 py-2">{t('no-comments-yet')}</div>;
  }

  const authorOf = (c: any) => c?.guestName || c?.account?.nickname || c?.account?.name || t('anonymous');
  // Resolve reply targets from the flat comment list via parentId.
  const nameById = new Map<number, string>();
  commentList.forEach((c: any) => nameById.set(c.id, authorOf(c)));

  return (
    <div className="bg-secondbackground rounded-lg px-1 py-2 mt-1">
      {commentList.map((comment: Comment['items'][0]) => {
        const parentName = comment.parentId ? nameById.get(comment.parentId) : null;
        return (
          <div key={comment.id} className="pb-[2px] ">
            <div className="ml-1 text-xs flex-1">
              <span className='font-bold text-primary'>{authorOf(comment)}</span>
              {parentName && (
                <span className='text-desc'> {t('reply-to')} <span className='font-bold text-primary/80'>{parentName}</span></span>
              )}
              <span className='text-desc mr-1'>:</span>
              {comment.content}
            </div>
          </div>
        );
      })}
    </div>
  );
});

export const ShowCommentDialog = async (noteId: number, highlightCommentId?: number) => {
  const blinko = RootStore.Get(BlinkoStore);
  const dialog = RootStore.Get(DialogStore);

  try {
    dialog.setData({
      isOpen: true,
      size: 'lg',
      title: i18n.t('comment'),
      content: <div className="flex justify-center py-4"><Spinner /></div>
    });

    const noteDetail = await blinko.noteDetail.call({ id: noteId });

    if (!noteDetail) {
      RootStore.Get(ToastPlugin).error(i18n.t('note-not-found'));
      dialog.setData({ isOpen: false });
      return;
    }

    dialog.setData({
      isOpen: true,
      size: 'lg',
      title: `${i18n.t('comment')} ${noteDetail._count?.comments ? `(${noteDetail._count.comments})` : ''}`,
      content: <CommentDialog blinkoItem={noteDetail} highlightCommentId={highlightCommentId} />
    });

  } catch (error) {
    console.error('Failed to load note detail:', error);
    RootStore.Get(ToastPlugin).error(i18n.t('failed-to-load-comments'));
    dialog.setData({ isOpen: false });
  }
};

export const CommentButton = observer(({ blinkoItem, alwaysShow = false }: { blinkoItem: Note, alwaysShow?: boolean }) => {
  const { t } = useTranslation();
  const isIOSDevice = useIsIOS();
  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    RootStore.Get(DialogStore).setData({
      isOpen: true,
      size: 'lg',
      title: `${i18n.t('comment')} ${blinkoItem._count?.comments ? `(${blinkoItem._count.comments})` : ''}`,
      content: <CommentDialog blinkoItem={blinkoItem} />
    });
  };

  return (
    <Tooltip content={t('comment')} delay={1500}>
      <div className="flex items-center gap-2">
        <Icon
          icon="akar-icons:comment"
          width="15"
          height="15"
          className={`cursor-pointer ml-2 ${isIOSDevice
            ? 'opacity-60'
            : `${alwaysShow ? '!text-ignore' : '!text-desc opacity-0 group-hover/card:opacity-100 group-hover/card:translate-x-0 translate-x-1'}`
            }`}
          onClick={handleClick}
        />
      </div>
    </Tooltip>
  );
});

export const CommentCount = observer(({ blinkoItem }: { blinkoItem: Note }) => {
  if (blinkoItem?._count?.comments == 0) return null;
  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    RootStore.Get(DialogStore).setData({
      isOpen: true,
      size: 'lg',
      title: `${i18n.t('comment')} ${blinkoItem._count?.comments ? `(${blinkoItem._count.comments})` : ''}`,
      content: <CommentDialog blinkoItem={blinkoItem} />
    });
  };
  return (
    <div className="flex items-center gap-1 hover:bg-background rounded-full px-1 py-0.5 cursor-pointer" onClick={handleClick}>
      <CommentButton blinkoItem={blinkoItem} alwaysShow={true} />
      <span className="text-sm text-ignore">{blinkoItem?._count?.comments}</span>
    </div>
  );
});
